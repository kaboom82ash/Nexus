import AuthenticationServices
import Capacitor
import CryptoKit
import Security
import UIKit

/// Native pieces the web code can't do itself: Keychain storage and the system
/// OAuth sheet. The JavaScript side is src/lib/native.ts.
@objc(NexusNativePlugin)
class NexusNativePlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "NexusNativePlugin"
    let jsName = "NexusNative"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "secureGet", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "secureSet", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "secureRemove", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "createPkce", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "authenticate", returnType: CAPPluginReturnPromise)
    ]

    /// Kept alive while the sign-in sheet is on screen. Main thread only.
    private var authSession: ASWebAuthenticationSession?

    // MARK: Keychain

    private func keychainQuery(_ key: String) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: Bundle.main.bundleIdentifier ?? "nexus",
            kSecAttrAccount as String: key
        ]
    }

    @objc func secureGet(_ call: CAPPluginCall) {
        guard let key = call.getString("key") else { return call.reject("Missing key") }
        var query = keychainQuery(key)
        query[kSecReturnData as String] = true
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        switch status {
        case errSecSuccess:
            guard let data = item as? Data, let value = String(data: data, encoding: .utf8) else {
                return call.reject("Unreadable Keychain item")
            }
            call.resolve(["value": value])
        case errSecItemNotFound:
            // An empty object: a bare resolve() reaches JavaScript as undefined.
            call.resolve([:])
        default:
            call.reject("Keychain read failed (\(status))")
        }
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

    private func base64Url(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    @objc func createPkce(_ call: CAPPluginCall) {
        // SymmetricKey is a convenient source of 32 secure random bytes.
        let random = SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) }
        let verifier = base64Url(random)
        let challenge = base64Url(Data(SHA256.hash(data: Data(verifier.utf8))))
        call.resolve(["verifier": verifier, "challenge": challenge])
    }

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
