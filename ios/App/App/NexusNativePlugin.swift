import AuthenticationServices
import Capacitor
import Security
import UIKit

/// Native pieces the web code can't do itself: Keychain storage and the system
/// OAuth sheet. The JavaScript side is src/lib/native.ts.
@objc(NexusNativePlugin)
class NexusNativePlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "NexusNativePlugin"
    let jsName = "NexusNative"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "secureAll", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "secureSet", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "secureRemove", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "authenticate", returnType: CAPPluginReturnPromise)
    ]

    /// Kept alive while the sign-in sheet is on screen. Main thread only.
    private var authSession: ASWebAuthenticationSession?

    // MARK: Keychain

    private let service = Bundle.main.bundleIdentifier ?? "nexus"

    private func keychainQuery(_ key: String) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key
        ]
    }

    @objc func secureAll(_ call: CAPPluginCall) {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecMatchLimit as String: kSecMatchLimitAll,
            kSecReturnAttributes as String: true,
            kSecReturnData as String: true
        ]
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            return call.reject("Keychain read failed (\(status))")
        }
        var items: [String: String] = [:]
        for item in result as? [[String: Any]] ?? [] {
            if let key = item[kSecAttrAccount as String] as? String,
               let data = item[kSecValueData as String] as? Data,
               let value = String(data: data, encoding: .utf8) {
                items[key] = value
            }
        }
        call.resolve(["items": items])
    }

    @objc func secureSet(_ call: CAPPluginCall) {
        guard let key = call.getString("key"), let value = call.getString("value") else {
            return call.reject("Missing key or value")
        }
        let query = keychainQuery(key)
        let attributes: [String: Any] = [
            kSecValueData as String: Data(value.utf8),
            // Never leaves this device, not even in a backup.
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        ]
        var status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            status = SecItemAdd(query.merging(attributes) { $1 } as CFDictionary, nil)
        }
        if status == errSecSuccess {
            call.resolve()
        } else {
            call.reject("Keychain write failed (\(status))")
        }
    }

    @objc func secureRemove(_ call: CAPPluginCall) {
        guard let key = call.getString("key") else { return call.reject("Missing key") }
        let status = SecItemDelete(keychainQuery(key) as CFDictionary)
        if status == errSecSuccess || status == errSecItemNotFound {
            call.resolve()
        } else {
            call.reject("Keychain delete failed (\(status))")
        }
    }

    // MARK: OAuth

    @objc func authenticate(_ call: CAPPluginCall) {
        guard let url = call.getString("url").flatMap(URL.init(string:)),
              let scheme = call.getString("callbackScheme") else {
            return call.reject("Missing url or callbackScheme")
        }
        DispatchQueue.main.async {
            guard self.authSession == nil else {
                return call.reject("Sign-in is already in progress")
            }
            let session = ASWebAuthenticationSession(url: url, callbackURLScheme: scheme) { callback, error in
                DispatchQueue.main.async {
                    self.authSession = nil
                    if let callback = callback {
                        call.resolve(["url": callback.absoluteString])
                    } else if (error as? ASWebAuthenticationSessionError)?.code == .canceledLogin {
                        call.reject("Sign-in cancelled")
                    } else {
                        call.reject(error?.localizedDescription ?? "Sign-in failed")
                    }
                }
            }
            session.presentationContextProvider = self
            self.authSession = session
            if !session.start() {
                self.authSession = nil
                call.reject("Could not open the sign-in sheet")
            }
        }
    }
}

extension NexusNativePlugin: ASWebAuthenticationPresentationContextProviding {
    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        bridge?.viewController?.view.window ?? ASPresentationAnchor()
    }
}
