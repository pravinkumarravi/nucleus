package dev.nucleus.android

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.view.WindowInsets
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import android.window.OnBackInvokedDispatcher
import org.json.JSONObject
import java.io.ByteArrayInputStream

/**
 * Reusable Nucleus Android Activity base class shipped inside node_modules/nucleus/android.
 * Consumer apps only need:
 *   class MainActivity : NucleusActivity()
 *
 * Automatically discovers the bundled *.nuc archive inside assets/, enforces permissions,
 * intercepts nucleus:// and https://nucleus.app/* requests, streams captured photos via
 * __nucleus_media/<id>, and wires the native Alert/Notify/Camera capabilities bridge.
 */
open class NucleusActivity : Activity() {
    /** Override to pin a specific archive filename in assets/, or leave null to auto-detect *.nuc. */
    protected open val archiveName: String? = null

    /** Override to restrict enabled capabilities; default allows core capabilities. */
    protected open val permissions: List<String> = listOf("alerts", "notifications", "camera")

    private lateinit var resolvedArchiveName: String
    private lateinit var webView: WebView
    private lateinit var archive: NucArchive
    protected lateinit var capabilities: CapabilitiesPlugin
        private set

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        resolvedArchiveName = archiveName ?: findBundledArchive()
        archive = assets.open(resolvedArchiveName).use { NucArchive.openStream(it) }

        val container = FrameLayout(this)
        container.setOnApplyWindowInsetsListener { view, insets ->
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val sys = insets.getInsets(
                    WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout()
                )
                view.setPadding(sys.left, sys.top, sys.right, sys.bottom)
            } else {
                @Suppress("DEPRECATION")
                view.setPadding(
                    insets.systemWindowInsetLeft,
                    insets.systemWindowInsetTop,
                    insets.systemWindowInsetRight,
                    insets.systemWindowInsetBottom
                )
            }
            insets
        }

        webView = WebView(this)
        webView.settings.javaScriptEnabled = true
        webView.settings.domStorageEnabled = true
        webView.settings.allowFileAccess = false
        webView.settings.allowContentAccess = false

        capabilities = CapabilitiesPlugin(this) { id, ok, payload, errorCode, error ->
            val resp = JSONObject().put("id", id).put("ok", ok)
            if (ok) {
                resp.put("result", payload ?: JSONObject.NULL)
            } else {
                val errBody = JSONObject()
                    .put("errorCode", errorCode ?: "ERR_UNAVAILABLE")
                    .put("error", error ?: "Native capability error")
                resp.put("error", "${errorCode ?: "ERR_UNAVAILABLE"}: ${error ?: "Native capability error"}")
                    .put("result", errBody)
            }
            sendBridgeResponse(webView, resp)
        }
        capabilities.setPermissions(permissions)

        webView.addJavascriptInterface(
            NucleusBridgeInterface(this, webView, archive, resolvedArchiveName, capabilities),
            "NucleusAndroid"
        )

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? {
                val url = request.url.toString()
                val archivePath = extractArchivePath(url) ?: return null
                if (archivePath.startsWith("__nucleus_media/")) {
                    val mediaId = archivePath
                        .removePrefix("__nucleus_media/")
                        .substringBefore('?')
                        .substringBefore('#')
                    return resolveMediaResponse(mediaId)
                }
                return resolveArchiveResponse(archivePath)
            }
        }

        container.addView(
            webView,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )
        setContentView(container)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT
            ) {
                if (::webView.isInitialized && webView.canGoBack()) {
                    webView.goBack()
                } else {
                    finish()
                }
            }
        }

        webView.loadUrl("https://nucleus.app/index.html")
    }

    private fun findBundledArchive(): String {
        val candidates = assets.list("")?.filter { it.endsWith(".nuc", ignoreCase = true) }.orEmpty()
        return candidates.firstOrNull()
            ?: error("No .nuc archive found in Android assets/. Run 'nucleus pack' or 'npm run build' first.")
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (::capabilities.isInitialized) {
            capabilities.onRequestPermissionsResult(requestCode, grantResults)
        }
    }

    @Deprecated("Deprecated in Java")
    @Suppress("DEPRECATION")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (::capabilities.isInitialized) {
            capabilities.onActivityResult(requestCode, resultCode, data)
        }
    }

    @Deprecated("Deprecated in Java")
    @Suppress("DEPRECATION")
    override fun onBackPressed() {
        if (::webView.isInitialized && webView.canGoBack()) {
            webView.goBack()
        } else {
            super.onBackPressed()
        }
    }

    override fun onDestroy() {
        if (::webView.isInitialized) {
            webView.destroy()
        }
        super.onDestroy()
    }

    private fun extractArchivePath(url: String): String? {
        val raw = when {
            url.startsWith("nucleus://app/") -> url.removePrefix("nucleus://app/")
            url.startsWith("nucleus://") -> url.removePrefix("nucleus://").substringAfter('/', "")
            url.startsWith("https://nucleus.app/") -> url.removePrefix("https://nucleus.app/")
            else -> return null
        }
        val cleaned = raw.substringBefore('#').substringBefore('?')
        return if (cleaned.isEmpty()) "index.html" else cleaned
    }

    private fun resolveMediaResponse(mediaId: String): WebResourceResponse {
        val headers = mapOf(
            "Access-Control-Allow-Origin" to "*",
            "Cache-Control" to "no-store"
        )
        val opened = capabilities.openMediaStream(mediaId)
        if (opened == null) {
            val msg = "Captured media not found".toByteArray(Charsets.UTF_8)
            return WebResourceResponse("text/plain", "utf-8", 404, "Not Found", headers, ByteArrayInputStream(msg))
        }
        val (mimeType, stream) = opened
        return WebResourceResponse(mimeType, null, 200, "OK", headers, stream)
    }

    private fun resolveArchiveResponse(path: String): WebResourceResponse {
        val headers = mapOf(
            "Access-Control-Allow-Origin" to "*",
            "X-Nucleus-Archive" to resolvedArchiveName,
            "Cache-Control" to "no-cache"
        )
        return try {
            val resource = archive.readEntry(path)
            val mimeBase = resource.mimeType.substringBefore(';').trim()
            val charset = if (resource.mimeType.contains("charset=", ignoreCase = true)) {
                resource.mimeType.substringAfter("charset=").substringBefore(';').trim()
            } else {
                "utf-8"
            }
            WebResourceResponse(
                mimeBase,
                charset,
                200,
                "OK",
                headers,
                ByteArrayInputStream(resource.data)
            )
        } catch (err: NucArchive.NucArchiveException) {
            val status = if (err.message?.contains("Invalid path") == true) 403 else 404
            val msg = (err.message ?: "Not found").toByteArray(Charsets.UTF_8)
            WebResourceResponse(
                "text/plain",
                "utf-8",
                status,
                if (status == 403) "Forbidden" else "Not Found",
                headers,
                ByteArrayInputStream(msg)
            )
        }
    }

    class NucleusBridgeInterface(
        private val activity: Activity,
        private val webView: WebView,
        private val archive: NucArchive,
        private val archiveName: String,
        private val capabilities: CapabilitiesPlugin
    ) {
        @JavascriptInterface
        fun postMessage(envelopeJson: String) {
            val req = JSONObject(envelopeJson)
            val id = req.getString("id")
            val channel = req.getString("channel")
            val payload = req.optJSONObject("payload")

            if (capabilities.canHandle(channel)) {
                capabilities.dispatch(id, channel, payload)
                return
            }

            val resp = JSONObject().put("id", id)
            try {
                val result: Any = when (channel) {
                    "nucleus:ping" -> JSONObject()
                        .put("ok", true)
                        .put("runtime", "nucleus-android")
                        .put("engine", "WebView+NucArchive")
                        .put("echo", req.opt("payload") ?: JSONObject.NULL)

                    "nucleus:version" -> JSONObject()
                        .put("framework", "nucleus")
                        .put("version", "0.1.0")
                        .put("platform", "android")
                        .put("archive", archiveName)
                        .put("entries", archive.entryCount)

                    "mobile:deviceInfo" -> {
                        val metrics = activity.resources.displayMetrics
                        JSONObject()
                            .put("platform", "android")
                            .put("protocol", "nucleus://")
                            .put("archive", archiveName)
                            .put("archiveEntries", archive.entryCount)
                            .put("manufacturer", Build.MANUFACTURER)
                            .put("model", Build.MODEL)
                            .put("osVersion", "Android ${Build.VERSION.RELEASE}")
                            .put("sdkInt", Build.VERSION.SDK_INT)
                            .put("screen", "${metrics.widthPixels}x${metrics.heightPixels}")
                    }

                    "mobile:toast" -> {
                        val text = payload?.optString("message", "Hello from Nucleus!")
                            ?: "Hello from Nucleus!"
                        activity.runOnUiThread {
                            Toast.makeText(activity, text, Toast.LENGTH_SHORT).show()
                        }
                        JSONObject().put("shown", true).put("message", text)
                    }

                    else -> throw IllegalArgumentException("Unknown IPC channel: $channel")
                }

                resp.put("ok", true).put("result", result)
            } catch (err: Exception) {
                resp.put("ok", false).put("error", err.message ?: "Native bridge error")
            }

            sendBridgeResponse(webView, resp)
        }
    }

    companion object {
        fun sendBridgeResponse(webView: WebView, resp: JSONObject) {
            val js = "window.__NUCLEUS_MOBILE_RESOLVE__ && window.__NUCLEUS_MOBILE_RESOLVE__(${JSONObject.quote(resp.toString())});"
            webView.post { webView.evaluateJavascript(js, null) }
        }
    }
}
