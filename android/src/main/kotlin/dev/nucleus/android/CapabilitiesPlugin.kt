package dev.nucleus.android

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ActivityNotFoundException
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.util.Base64
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/**
 * Extensible native capability plugin registry for Android.
 * Enforces configured capability allowlists before running handlers for:
 * - nucleus:alert.show (AlertDialog)
 * - nucleus:notify.show (NotificationManager high-priority + PendingIntent + API 33+ POST_NOTIFICATIONS)
 * - nucleus:camera.capture (CAMERA runtime permission + ACTION_IMAGE_CAPTURE via MediaStore)
 */
class CapabilitiesPlugin(
    private val activity: Activity,
    private val emitResponse: (id: String, ok: Boolean, payload: JSONObject?, errorCode: String?, error: String?) -> Unit
) {
    private data class HandlerEntry(
        val requiredPermission: String?,
        val handle: (id: String, payload: JSONObject) -> Unit
    )

    private val handlers = LinkedHashMap<String, HandlerEntry>()
    private val allowedCapabilities = HashSet<String>()
    private val mediaStoreMap = ConcurrentHashMap<String, Uri>()
    private var enforcePermissions = false

    private var pendingPermissionAction: ((granted: Boolean) -> Unit)? = null

    private var pendingCameraId: String? = null
    private var pendingCameraUri: Uri? = null
    private var pendingCameraFacing: String = "back"

    init {
        register("nucleus:alert.show", "alerts") { id, payload ->
            handleAlert(id, payload)
        }
        register("nucleus:notify.show", "notifications") { id, payload ->
            handleNotify(id, payload)
        }
        register("nucleus:camera.capture", "camera") { id, payload ->
            handleCamera(id, payload)
        }
    }

    fun setPermissions(permissions: Collection<String>) {
        enforcePermissions = true
        allowedCapabilities.clear()
        allowedCapabilities.addAll(permissions)
    }

    fun register(
        channel: String,
        requiredPermission: String?,
        handler: (id: String, payload: JSONObject) -> Unit
    ) {
        handlers[channel] = HandlerEntry(requiredPermission, handler)
    }

    fun canHandle(channel: String): Boolean = handlers.containsKey(channel)

    fun openMediaStream(mediaId: String): Pair<String, InputStream>? {
        val uri = mediaStoreMap[mediaId] ?: return null
        val mime = activity.contentResolver.getType(uri) ?: "image/jpeg"
        val stream = runCatching { activity.contentResolver.openInputStream(uri) }.getOrNull() ?: return null
        return mime to stream
    }

    fun dispatch(id: String, channel: String, payload: JSONObject?) {
        val entry = handlers[channel]
        if (entry == null) {
            emitResponse(id, false, null, "ERR_UNAVAILABLE", "Unknown capability channel: $channel")
            return
        }
        val reqPerm = entry.requiredPermission
        if (enforcePermissions && reqPerm != null && !allowedCapabilities.contains(reqPerm) && !allowedCapabilities.contains(channel)) {
            emitResponse(id, false, null, "ERR_PERMISSION_DENIED", "Capability '$reqPerm' is not permitted in nucleus.config.json")
            return
        }
        entry.handle(id, payload ?: JSONObject())
    }

    fun onRequestPermissionsResult(requestCode: Int, grantResults: IntArray) {
        if (requestCode != REQ_PERMISSION) return
        val action = pendingPermissionAction
        pendingPermissionAction = null
        val granted = grantResults.isNotEmpty() && grantResults.all { it == PackageManager.PERMISSION_GRANTED }
        action?.invoke(granted)
    }

    fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode != REQ_CAMERA) return
        val id = pendingCameraId ?: return
        val uri = pendingCameraUri
        val facing = pendingCameraFacing
        pendingCameraId = null
        pendingCameraUri = null

        if (resultCode != Activity.RESULT_OK) {
            if (uri != null) {
                runCatching { activity.contentResolver.delete(uri, null, null) }
            }
            emitResponse(id, false, null, "ERR_CANCELLED", "Camera capture was cancelled by the user.")
            return
        }

        // Prefer the MediaStore URI written via EXTRA_OUTPUT; expose via secure virtual route
        // so WebView renders <img> cleanly while keeping allowContentAccess/allowFileAccess = false.
        val returnedUri = uri ?: data?.data
        if (returnedUri != null) {
            val mediaId = UUID.randomUUID().toString()
            mediaStoreMap[mediaId] = returnedUri
            val previewUrl = "https://nucleus.app/__nucleus_media/$mediaId"
            val result = JSONObject()
                .put("uri", previewUrl)
                .put("nativeUri", returnedUri.toString())
                .put("mimeType", activity.contentResolver.getType(returnedUri) ?: "image/jpeg")
                .put("facing", facing)
            Log.i(TAG, "Camera capture saved to $returnedUri -> $previewUrl")
            emitResponse(id, true, result, null, null)
            return
        }

        @Suppress("DEPRECATION")
        val thumb = data?.extras?.get("data") as? Bitmap
        if (thumb != null) {
            val baos = ByteArrayOutputStream()
            thumb.compress(Bitmap.CompressFormat.JPEG, 85, baos)
            val dataUrl = "data:image/jpeg;base64," + Base64.getEncoder().encodeToString(baos.toByteArray())
            val result = JSONObject()
                .put("uri", dataUrl)
                .put("mimeType", "image/jpeg")
                .put("width", thumb.width)
                .put("height", thumb.height)
                .put("facing", facing)
            emitResponse(id, true, result, null, null)
            return
        }

        emitResponse(id, false, null, "ERR_UNAVAILABLE", "Camera did not return image data.")
    }

    private fun handleAlert(id: String, payload: JSONObject) {
        val title = payload.optString("title", "Alert")
        val message = payload.optString("message", "")
        val buttonsJson = payload.optJSONArray("buttons") ?: JSONArray().put(
            JSONObject().put("label", "OK").put("role", "default")
        )

        activity.runOnUiThread {
            var responded = false
            fun finish(index: Int, label: String, dismissed: Boolean) {
                if (responded) return
                responded = true
                emitResponse(
                    id,
                    true,
                    JSONObject()
                        .put("buttonIndex", index)
                        .put("label", label)
                        .put("dismissed", dismissed),
                    null,
                    null
                )
            }

            val builder = AlertDialog.Builder(activity)
                .setTitle(title)
                .setMessage(message)
                .setOnCancelListener { finish(-1, "", true) }

            val count = minOf(buttonsJson.length(), 3)
            for (i in 0 until count) {
                val btn = buttonsJson.optJSONObject(i)
                val label = btn?.optString("label", "OK") ?: "OK"
                val role = btn?.optString("role", "default") ?: "default"
                when {
                    i == 0 && role != "cancel" -> builder.setPositiveButton(label) { _, _ -> finish(i, label, false) }
                    role == "cancel" || i == 1 -> builder.setNegativeButton(label) { _, _ -> finish(i, label, false) }
                    else -> builder.setNeutralButton(label) { _, _ -> finish(i, label, false) }
                }
            }
            builder.show()
        }
    }

    private fun handleNotify(id: String, payload: JSONObject) {
        val title = payload.optString("title", "Nucleus")
        val body = payload.optString("body", "")
        val noteId = payload.optString("id", "nucleus-note-${System.currentTimeMillis()}")
        val rawChannel = payload.optString("channel", "")
        // Use a dedicated high-importance channel ID so heads-up banners appear immediately
        val channelId = if (rawChannel.isBlank() || rawChannel == "default") "nucleus_high_v2" else rawChannel

        val postBlock = {
            activity.runOnUiThread {
                try {
                    val manager = activity.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        val channel = NotificationChannel(
                            channelId,
                            "Nucleus Alerts",
                            NotificationManager.IMPORTANCE_HIGH
                        ).apply {
                            description = "Nucleus app notifications"
                            enableVibration(true)
                        }
                        manager.createNotificationChannel(channel)
                    }

                    val launchIntent = Intent(activity, activity::class.java).apply {
                        flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
                    }
                    val piFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                    } else {
                        PendingIntent.FLAG_UPDATE_CURRENT
                    }
                    val contentIntent = PendingIntent.getActivity(activity, 0, launchIntent, piFlags)

                    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        Notification.Builder(activity, channelId)
                    } else {
                        @Suppress("DEPRECATION")
                        Notification.Builder(activity)
                            .setPriority(Notification.PRIORITY_HIGH)
                            .setDefaults(Notification.DEFAULT_ALL)
                    }

                    val notification = builder
                        .setContentTitle(title)
                        .setContentText(body)
                        .setSmallIcon(if (activity.applicationInfo.icon != 0) activity.applicationInfo.icon else android.R.drawable.ic_dialog_info)
                        .setContentIntent(contentIntent)
                        .setAutoCancel(true)
                        .build()

                    manager.notify(noteId.hashCode(), notification)
                    Log.i(TAG, "Posted notification id=$noteId channel=$channelId enabled=${manager.areNotificationsEnabled()}")
                    emitResponse(
                        id,
                        true,
                        JSONObject()
                            .put("shown", manager.areNotificationsEnabled())
                            .put("id", noteId)
                            .put("channel", channelId)
                            .put("backend", "android-notification-manager"),
                        null,
                        null
                    )
                } catch (err: Exception) {
                    Log.e(TAG, "Notification failed", err)
                    emitResponse(id, false, null, "ERR_UNAVAILABLE", err.message ?: "Notification failed")
                }
            }
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            requestRuntimePermission(id, Manifest.permission.POST_NOTIFICATIONS) { granted ->
                if (granted) postBlock()
                else emitResponse(id, false, null, "ERR_PERMISSION_DENIED", "POST_NOTIFICATIONS permission denied.")
            }
        } else {
            postBlock()
        }
    }

    private fun handleCamera(id: String, payload: JSONObject) {
        if (!activity.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) {
            emitResponse(id, false, null, "ERR_UNAVAILABLE", "No camera hardware available on this device.")
            return
        }

        val facing = if (payload.optString("facing") == "front") "front" else "back"
        val launchCamera = {
            activity.runOnUiThread {
                var outputUri: Uri? = null
                try {
                    val values = ContentValues().apply {
                        put(MediaStore.Images.Media.DISPLAY_NAME, "nucleus_${System.currentTimeMillis()}.jpg")
                        put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg")
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                            put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/Nucleus")
                        }
                    }
                    outputUri = activity.contentResolver.insert(
                        MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
                        values
                    )

                    val intent = Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
                        if (outputUri != null) {
                            putExtra(MediaStore.EXTRA_OUTPUT, outputUri)
                            addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
                        }
                        if (facing == "front") {
                            putExtra("android.intent.extras.CAMERA_FACING", 1)
                            putExtra("android.intent.extras.LENS_FACING_FRONT", 1)
                            putExtra("android.intent.extra.USE_FRONT_CAMERA", true)
                        }
                    }

                    pendingCameraId = id
                    pendingCameraUri = outputUri
                    pendingCameraFacing = facing
                    Log.i(TAG, "Launching camera intent uri=$outputUri facing=$facing")
                    @Suppress("DEPRECATION")
                    activity.startActivityForResult(intent, REQ_CAMERA)
                } catch (err: ActivityNotFoundException) {
                    if (outputUri != null) runCatching { activity.contentResolver.delete(outputUri, null, null) }
                    pendingCameraId = null
                    pendingCameraUri = null
                    Log.e(TAG, "No camera app found", err)
                    emitResponse(id, false, null, "ERR_UNAVAILABLE", "No camera app available to handle capture.")
                } catch (err: Exception) {
                    if (outputUri != null) runCatching { activity.contentResolver.delete(outputUri, null, null) }
                    pendingCameraId = null
                    pendingCameraUri = null
                    Log.e(TAG, "Camera launch failed", err)
                    emitResponse(id, false, null, "ERR_UNAVAILABLE", err.message ?: "Camera launch failed.")
                }
            }
        }

        if (activity.checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            requestRuntimePermission(id, Manifest.permission.CAMERA) { granted ->
                if (granted) launchCamera()
                else emitResponse(id, false, null, "ERR_PERMISSION_DENIED", "CAMERA permission denied.")
            }
        } else {
            launchCamera()
        }
    }

    private fun requestRuntimePermission(
        id: String,
        permission: String,
        callback: (granted: Boolean) -> Unit
    ) {
        if (pendingPermissionAction != null) {
            emitResponse(id, false, null, "ERR_CANCELLED", "Another permission request is already in progress.")
            return
        }
        pendingPermissionAction = callback
        activity.runOnUiThread {
            activity.requestPermissions(arrayOf(permission), REQ_PERMISSION)
        }
    }

    companion object {
        private const val TAG = "NucleusCap"
        private const val REQ_PERMISSION = 4101
        private const val REQ_CAMERA = 4102
    }
}
