import SwiftUI
import UIKit

// MARK: - غطاء الخصوصية
/// يضبّب محتوى التطبيق كاملاً (بما فيه الأوراق المنبثقة ونافذة المشاركة) عبر نافذة مستقلة
/// تعلو نافذة التطبيق — فلا يظهر المحتوى في مبدّل التطبيقات، ويبقى مضبَّباً حتى التحقق.
/// طبقة SwiftUI عادية لا تكفي لأن الأوراق تُعرض في طبقة عرض فوقها.
extension View {
    /// - Parameters:
    ///   - isActive: إظهار الغطاء المضبَّب
    ///   - showsLock: عرض واجهة فتح القفل فوق الضباب (وإلا فضباب فقط)
    func privacyShield(isActive: Bool, showsLock: Bool) -> some View {
        modifier(PrivacyShieldModifier(isActive: isActive, showsLock: showsLock))
    }
}

private struct PrivacyShieldModifier: ViewModifier {
    let isActive: Bool
    let showsLock: Bool

    @Environment(AuthService.self) private var auth
    @State private var controller = PrivacyShieldController()

    func body(content: Content) -> some View {
        content
            // التقاط مشهد النافذة الحالية (يدعم النوافذ المتعددة على iPad)
            .background {
                WindowSceneReader {
                    controller.scene = $0
                    update()
                }
            }
            .onChange(of: isActive, initial: true) { update() }
            .onChange(of: showsLock) { update() }
    }

    private func update() {
        controller.update(isActive: isActive) {
            PrivacyShieldView(showsLock: showsLock)
                .environment(auth)
                .environment(\.layoutDirection, .rightToLeft)
                .environment(\.locale, AppLocale.arabic)
        }
    }
}

/// محتوى نافذة الغطاء: مادة ضبابية سميكة تغطي الشاشة، وواجهة القفل فوقها عند الحاجة
private struct PrivacyShieldView: View {
    let showsLock: Bool

    var body: some View {
        ZStack {
            Rectangle()
                .fill(.thickMaterial)
                .ignoresSafeArea()
            if showsLock {
                LockView(overContent: true)
            }
        }
    }
}

// MARK: - إدارة نافذة الغطاء
@MainActor
private final class PrivacyShieldController {
    weak var scene: UIWindowScene?
    private var window: UIWindow?
    private var hosting: UIHostingController<AnyView>?

    func update(isActive: Bool, content: () -> some View) {
        guard isActive else { hide(); return }
        guard let scene else { return }

        if let hosting, let window, window.windowScene === scene {
            hosting.rootView = AnyView(content())
            return
        }

        let hosting = UIHostingController(rootView: AnyView(content()))
        hosting.view.backgroundColor = .clear
        let window = UIWindow(windowScene: scene)
        window.windowLevel = .alert + 1
        window.backgroundColor = .clear
        window.rootViewController = hosting
        // نافذة مفتاحية لتستقبل لوحة المفاتيح عند كتابة كلمة المرور
        window.makeKeyAndVisible()
        self.window = window
        self.hosting = hosting
    }

    private func hide() {
        guard let window else { return }
        window.isHidden = true
        self.window = nil
        hosting = nil
        // إعادة النافذة المفتاحية لنافذة التطبيق
        scene?.windows.first { $0.windowLevel == .normal }?.makeKey()
    }
}

// MARK: - قارئ مشهد النافذة
private struct WindowSceneReader: UIViewRepresentable {
    let onScene: (UIWindowScene?) -> Void

    func makeUIView(context: Context) -> ReaderView {
        let view = ReaderView()
        view.onScene = onScene
        view.isUserInteractionEnabled = false
        return view
    }

    func updateUIView(_ uiView: ReaderView, context: Context) {
        uiView.onScene = onScene
    }

    final class ReaderView: UIView {
        var onScene: ((UIWindowScene?) -> Void)?

        override func didMoveToWindow() {
            super.didMoveToWindow()
            onScene?(window?.windowScene)
        }
    }
}
