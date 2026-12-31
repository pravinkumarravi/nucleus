import AVFoundation
import UIKit
import UserNotifications

/// Native iOS capabilities bridge for Nucleus:
/// - nucleus:alert.show (UIAlertController)
/// - nucleus:notify.show (UNUserNotificationCenter)
/// - nucleus:camera.capture (UIImagePickerController + AVCaptureDevice permissions)
final class CapabilitiesBridge: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
    typealias EmitFn = (_ id: String, _ ok: Bool, _ result: [String: Any]?, _ errorCode: String?, _ error: String?) -> Void

    private weak var presenter: UIViewController?
    private let emit: EmitFn
    private var allowedPermissions: Set<String> = ["alerts", "notifications", "camera"]
    private var pendingCameraId: String?
    private var pendingCameraFacing: String = "back"

    init(presenter: UIViewController, emit: @escaping EmitFn) {
        self.presenter = presenter
        self.emit = emit
        super.init()
    }

    func setPermissions(_ permissions: [String]) {
        self.allowedPermissions = Set(permissions)
    }

    func canHandle(_ channel: String) -> Bool {
        return channel == "nucleus:alert.show" ||
               channel == "nucleus:notify.show" ||
               channel == "nucleus:camera.capture"
    }

    func dispatch(id: String, channel: String, payload: [String: Any]) {
        switch channel {
        case "nucleus:alert.show":
            guard allowedPermissions.contains("alerts") else {
                emit(id, false, nil, "ERR_PERMISSION_DENIED", "alerts permission is not enabled")
                return
            }
            handleAlert(id: id, payload: payload)
        case "nucleus:notify.show":
            guard allowedPermissions.contains("notifications") else {
                emit(id, false, nil, "ERR_PERMISSION_DENIED", "notifications permission is not enabled")
                return
            }
            handleNotify(id: id, payload: payload)
        case "nucleus:camera.capture":
            guard allowedPermissions.contains("camera") else {
                emit(id, false, nil, "ERR_PERMISSION_DENIED", "camera permission is not enabled")
                return
            }
            handleCamera(id: id, payload: payload)
        default:
            emit(id, false, nil, "ERR_UNAVAILABLE", "Unknown capability channel: \(channel)")
        }
    }

    private func handleAlert(id: String, payload: [String: Any]) {
        let title = payload["title"] as? String ?? "Alert"
        let message = payload["message"] as? String ?? ""
        let buttons = payload["buttons"] as? [[String: Any]] ?? [["label": "OK", "role": "default"]]

        DispatchQueue.main.async { [weak self] in
            guard let self = self, let presenter = self.presenter else { return }
            let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
            for (index, btn) in buttons.enumerated() {
                let label = btn["label"] as? String ?? "OK"
                let role = btn["role"] as? String ?? "default"
                let style: UIAlertAction.Style = role == "cancel" ? .cancel : (role == "destructive" ? .destructive : .default)
                alert.addAction(UIAlertAction(title: label, style: style) { _ in
                    self.emit(id, true, ["buttonIndex": index, "label": label, "dismissed": false], nil, nil)
                })
            }
            presenter.present(alert, animated: true)
        }
    }

    private func handleNotify(id: String, payload: [String: Any]) {
        let title = payload["title"] as? String ?? "Nucleus"
        let body = payload["body"] as? String ?? ""
        let noteId = payload["id"] as? String ?? "nucleus-note"
        let channel = payload["channel"] as? String ?? "default"

        let center = UNUserNotificationCenter.current()
        center.requestAuthorization(options: [.alert, .sound, .badge]) { [weak self] granted, error in
            guard let self = self else { return }
            if let error = error {
                self.emit(id, false, nil, "ERR_UNAVAILABLE", error.localizedDescription)
                return
            }
            guard granted else {
                self.emit(id, false, nil, "ERR_PERMISSION_DENIED", "Notification permission denied")
                return
            }
            let content = UNMutableNotificationContent()
            content.title = title
            content.body = body
            content.sound = .default
            content.threadIdentifier = channel
            let request = UNNotificationRequest(identifier: noteId, content: content, trigger: nil)
            center.add(request) { addError in
                if let addError = addError {
                    self.emit(id, false, nil, "ERR_UNAVAILABLE", addError.localizedDescription)
                } else {
                    self.emit(id, true, ["shown": true, "id": noteId, "channel": channel, "backend": "ios-un-center"], nil, nil)
                }
            }
        }
    }

    private func handleCamera(id: String, payload: [String: Any]) {
        guard UIImagePickerController.isSourceTypeAvailable(.camera) else {
            emit(id, false, nil, "ERR_UNAVAILABLE", "No camera available on this device")
            return
        }

        let facing = (payload["facing"] as? String == "front") ? "front" : "back"
        let presentPicker: () -> Void = { [weak self] in
            DispatchQueue.main.async {
                guard let self = self, let presenter = self.presenter else { return }
                let picker = UIImagePickerController()
                picker.sourceType = .camera
                picker.cameraDevice = facing == "front" ? .front : .rear
                picker.delegate = self
                self.pendingCameraId = id
                self.pendingCameraFacing = facing
                presenter.present(picker, animated: true)
            }
        }

        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized:
            presentPicker()
        case .notDetermined:
            AVCaptureDevice.requestAccess(for: .video) { [weak self] granted in
                if granted {
                    presentPicker()
                } else {
                    self?.emit(id, false, nil, "ERR_PERMISSION_DENIED", "Camera permission denied")
                }
            }
        default:
            emit(id, false, nil, "ERR_PERMISSION_DENIED", "Camera permission denied")
        }
    }

    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
        picker.dismiss(animated: true)
        if let id = pendingCameraId {
            pendingCameraId = nil
            emit(id, false, nil, "ERR_CANCELLED", "Camera capture was cancelled")
        }
    }

    func imagePickerController(
        _ picker: UIImagePickerController,
        didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]
    ) {
        picker.dismiss(animated: true)
        guard let id = pendingCameraId else { return }
        pendingCameraId = nil

        guard let image = info[.originalImage] as? UIImage,
              let data = image.jpegData(compressionQuality: 0.85) else {
            emit(id, false, nil, "ERR_UNAVAILABLE", "Failed to encode captured image")
            return
        }

        let url = FileManager.default.temporaryDirectory.appendingPathComponent("nucleus_\(UUID().uuidString).jpg")
        do {
            try data.write(to: url)
            emit(
                id,
                true,
                [
                    "uri": url.absoluteString,
                    "mimeType": "image/jpeg",
                    "width": Int(image.size.width),
                    "height": Int(image.size.height),
                    "facing": pendingCameraFacing
                ],
                nil,
                nil
            )
        } catch {
            emit(id, false, nil, "ERR_UNAVAILABLE", error.localizedDescription)
        }
    }
}
