import SwiftUI

// MARK: - Island Notification

enum IslandNotification: Equatable {
    case none
    case syncing
    case success(String)
    case failed(String)
    case offline
}

// MARK: - Island Manager

@Observable
@MainActor
final class IslandManager {
    static let shared = IslandManager()
    var current: IslandNotification = .none
    private var dismissTask: Task<Void, Never>?
    private init() {}

    func show(_ notif: IslandNotification, autoDismiss: Double = 3.0) {
        dismissTask?.cancel()
        dismissTask = nil
        current = notif
        // الشريط غير قابل للتركيز، لذا نعلن الرسالة لـ VoiceOver
        if case .failed(let msg) = notif {
            AccessibilityNotification.Announcement(msg).post()
        } else if case .success(let msg) = notif {
            AccessibilityNotification.Announcement(msg).post()
        }
        guard notif != .none, autoDismiss > 0 else { return }
        dismissTask = Task {
            try? await Task.sleep(for: .seconds(autoDismiss))
            guard !Task.isCancelled else { return }
            current = .none
        }
    }

    func dismiss() {
        show(.none, autoDismiss: 0)
    }
}

// MARK: - Dynamic Island Drop Banner

/// إشعار أسود يقطر من الجزيرة الديناميكية مثل كرة Siri:
/// القطرة تنفصل عن الجزيرة بعنق سائل ثم تتمدد إلى كبسولة تحمل الرسالة، وتعود إليها عند الإخفاء.
/// الالتحام السائل (metaball) يُرسم عبر Canvas بتمويه ثم عتبة شفافية.
struct DynamicIslandBanner: View {

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// آخر إشعار معروض — يبقى أثناء حركة الإخفاء حتى لا يختفي النص قبل عودة القطرة
    @State private var displayed: IslandNotification = .none
    @State private var shownAt: Date?
    @State private var hiddenAt: Date?
    /// عرض الكبسولة يتغيّر بنعومة عند تبدّل الرسالة (مزامنة ← نجاح)
    @State private var widthFrom: CGFloat = 0
    @State private var widthTo: CGFloat = 0
    @State private var widthChangedAt = Date.distantPast
    @State private var contentWidth: CGFloat = 0

    private var current: IslandNotification { IslandManager.shared.current }

    // أبعاد الكبسولة
    private let pillHeight: CGFloat = 40
    private let pillPadding: CGFloat = 18
    private let gap: CGFloat = 14

    // توقيتات الحركة (ثوانٍ)
    private let showDuration: TimeInterval = 1.2
    private let hideDuration: TimeInterval = 0.62

    var body: some View {
        GeometryReader { proxy in
            let topInset = proxy.safeAreaInsets.top
            let anchor = islandRect(width: proxy.size.width, topInset: topInset)
            let maxPillWidth = proxy.size.width - 32
            let canvasHeight = anchor.maxY + gap + pillHeight + 40

            if shownAt != nil || hiddenAt != nil {
                TimelineView(.animation(paused: isSettled)) { timeline in
                    let state = blobState(at: timeline.date, anchor: anchor, maxPillWidth: maxPillWidth)
                    ZStack(alignment: .topLeading) {
                        blobCanvas(state: state, anchor: anchor)

                        // كبسولة حادّة الحواف فوق ناتج العتبة بعد استقرار الشكل + حافة متوهجة خفيفة
                        Capsule()
                            .fill(.black)
                            .overlay { rim }
                            .frame(width: state.dropRect.width, height: state.dropRect.height)
                            .position(x: state.dropRect.midX, y: state.dropRect.midY)
                            .opacity(state.crispOpacity)

                        content(maxWidth: maxPillWidth - pillPadding * 2)
                            .position(x: state.dropRect.midX, y: state.dropRect.midY)
                            .opacity(state.contentOpacity)
                            .blur(radius: (1 - state.contentOpacity) * 4)
                    }
                    .frame(width: proxy.size.width, height: canvasHeight, alignment: .topLeading)
                }
                .offset(y: -topInset)
            }
        }
        // نسخة مخفية لقياس عرض المحتوى المثالي
        .background {
            content(maxWidth: .infinity)
                .fixedSize()
                .hidden()
                .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { contentWidth = $0 }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
        .onChange(of: current, initial: true) { _, new in handleChange(new) }
        .onChange(of: contentWidth) { _, _ in retargetWidth() }
    }

    // MARK: - المحتوى

    private func content(maxWidth: CGFloat) -> some View {
        HStack(spacing: 8) {
            Group {
                if displayed == .syncing {
                    Image(systemName: iconName)
                        .symbolEffect(.rotate, options: .repeat(.continuous))
                } else {
                    Image(systemName: iconName)
                        .contentTransition(.symbolEffect(.replace))
                }
            }
            .foregroundStyle(iconColor)

            Text(notifText)
                .foregroundStyle(.white)
                .lineLimit(1)
                .minimumScaleFactor(0.75)
                .contentTransition(.opacity)
        }
        .font(.system(.footnote, weight: .semibold))
        .frame(maxWidth: maxWidth)
        .animation(.smooth(duration: 0.3), value: displayed)
    }

    /// حافة بألوان Siri تدور أثناء المزامنة، وحافة بلون الحالة عند النتيجة
    private var rim: some View {
        TimelineView(.animation(paused: displayed != .syncing || reduceMotion)) { tl in
            let angle = tl.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 3) / 3 * 360
            Capsule()
                .strokeBorder(
                    displayed == .syncing
                        ? AnyShapeStyle(AngularGradient(
                            colors: [.cyan, .blue, .purple, .pink, .orange, .cyan],
                            center: .center, angle: .degrees(angle)))
                        : AnyShapeStyle(iconColor),
                    lineWidth: 1
                )
                .opacity(0.55)
                .blur(radius: 1.5)
        }
    }

    // MARK: - رسم القطرة (metaball)

    private func blobCanvas(state: BlobState, anchor: CGRect) -> some View {
        Canvas { ctx, _ in
            ctx.addFilter(.alphaThreshold(min: 0.5, color: .black))
            ctx.addFilter(.blur(radius: 7))
            ctx.drawLayer { layer in
                layer.fill(Path(roundedRect: anchor, cornerRadius: anchor.height / 2), with: .color(.black))
                for neck in state.neck where neck.width > 0.5 {
                    layer.fill(Path(ellipseIn: neck), with: .color(.black))
                }
                let r = min(state.dropRect.width, state.dropRect.height) / 2
                layer.fill(Path(roundedRect: state.dropRect, cornerRadius: r), with: .color(.black))
            }
        }
    }

    /// موضع الجزيرة الديناميكية (أصغر قليلاً من الحقيقية لتختفي داخلها).
    /// بدونها (iPad / الوضع الأفقي / أجهزة النوتش) تقطر القطرة من الحافة العلوية للشاشة.
    private func islandRect(width: CGFloat, topInset: CGFloat) -> CGRect {
        let hasIsland = UIDevice.current.userInterfaceIdiom == .phone && topInset >= 51
        if hasIsland {
            let size = CGSize(width: 118, height: 33)
            return CGRect(x: (width - size.width) / 2, y: 13, width: size.width, height: size.height)
        }
        return CGRect(x: (width - 160) / 2, y: -42, width: 160, height: 40)
    }

    // MARK: - حالة الحركة

    private struct BlobState {
        var dropRect: CGRect
        var neck: [CGRect] = []
        var contentOpacity: Double = 0
        var crispOpacity: Double = 0
    }

    private var isSettled: Bool {
        guard let shownAt, hiddenAt == nil else { return hiddenAt == nil && shownAt == nil }
        let now = Date()
        return now.timeIntervalSince(shownAt) > showDuration
            && now.timeIntervalSince(widthChangedAt) > 0.8
    }

    private func blobState(at now: Date, anchor: CGRect, maxPillWidth: CGFloat) -> BlobState {
        let restY = anchor.maxY + gap + pillHeight / 2
        let startY = anchor.midY
        let startD: CGFloat = min(anchor.height, 30)

        // عرض الكبسولة الحالي مع انتقال نابض بين القيم
        let ws = Spring(duration: 0.45, bounce: 0.2)
            .value(target: 1.0, time: now.timeIntervalSince(widthChangedAt))
        let pillWidth = min(maxPillWidth, widthFrom + (widthTo - widthFrom) * ws)

        func rect(centerY: CGFloat, width: CGFloat, height: CGFloat) -> CGRect {
            CGRect(x: anchor.midX - width / 2, y: centerY - height / 2, width: width, height: height)
        }

        // تقليل الحركة: ظهور/اختفاء بالتلاشي في الموضع النهائي
        if reduceMotion {
            let final = rect(centerY: restY, width: pillWidth, height: pillHeight)
            var o: Double = 1
            if let shownAt { o = clamp(now.timeIntervalSince(shownAt) / 0.25) }
            if let hiddenAt { o = 1 - clamp(now.timeIntervalSince(hiddenAt) / 0.25) }
            return BlobState(dropRect: final, contentOpacity: o, crispOpacity: o)
        }

        // الإخفاء: تنكمش الكبسولة إلى قطرة ثم تصعد وتذوب في الجزيرة
        if let hiddenAt {
            let u = now.timeIntervalSince(hiddenAt)
            let collapse = easeInOut(clamp(u / 0.26))
            let rise = easeIn(clamp((u - 0.16) / 0.42))
            let d = lerp(pillHeight, startD * 0.7, rise)
            let w = lerp(pillWidth, pillHeight, collapse) * (d / pillHeight)
            let stretch = 1 + 0.22 * sin(.pi * rise)
            let cy = lerp(restY, startY, rise)
            let drop = rect(centerY: cy, width: max(w, d * 0.9), height: d * stretch)
            return BlobState(
                dropRect: drop,
                neck: neck(from: anchor, to: drop, strength: rise),
                contentOpacity: 1 - clamp(u / 0.14),
                crispOpacity: 1 - clamp(u / 0.06)
            )
        }

        guard let shownAt else { return BlobState(dropRect: .zero) }
        let t = now.timeIntervalSince(shownAt)

        // ١) القطرة تنزل من الجزيرة بنابض خفيف وتستطيل أثناء السقوط
        let fall = Spring(duration: 0.6, bounce: 0.28).value(target: 1.0, time: t)
        let fallClamped = clamp(fall)
        let d = lerp(startD, pillHeight, fallClamped)
        let stretch = 1 + 0.28 * sin(.pi * fallClamped)
        let cy = lerp(startY, restY, fall)

        // ٢) بعد الانفصال تتمدد القطرة أفقياً إلى كبسولة
        let expand = Spring(duration: 0.55, bounce: 0.3).value(target: 1.0, time: max(0, t - 0.32))
        let w = t < 0.32 ? d : lerp(pillHeight, pillWidth, expand)

        let drop = rect(centerY: cy, width: max(w, d), height: d * stretch)
        // العنق السائل يرقّ حتى ينقطع
        let neckStrength = 1 - clamp((t - 0.08) / 0.34)

        return BlobState(
            dropRect: drop,
            neck: neck(from: anchor, to: drop, strength: neckStrength),
            contentOpacity: clamp((t - 0.5) / 0.3),
            crispOpacity: clamp((t - 0.9) / 0.2)
        )
    }

    /// دوائر صغيرة بين الجزيرة والقطرة؛ يدمجها التمويه في خيط سائل
    private func neck(from anchor: CGRect, to drop: CGRect, strength: Double) -> [CGRect] {
        guard strength > 0 else { return [] }
        let top = anchor.maxY - 4
        let bottom = drop.minY + 4
        guard bottom > top else { return [] }
        return [0.3, 0.6].map { f in
            let y = top + (bottom - top) * f
            let size = CGFloat(strength) * (f < 0.5 ? 16 : 12)
            return CGRect(x: anchor.midX - size / 2, y: y - size / 2, width: size, height: size)
        }
    }

    // MARK: - تغيّر الحالة

    private func handleChange(_ new: IslandNotification) {
        let now = Date()
        if new == .none {
            guard shownAt != nil else { return }
            hiddenAt = now
            shownAt = nil
            // إزالة العرض بعد انتهاء حركة الصعود — ما لم يظهر إشعار جديد في الأثناء
            Task {
                try? await Task.sleep(for: .seconds(hideDuration))
                if let h = hiddenAt, Date().timeIntervalSince(h) >= hideDuration - 0.01 {
                    hiddenAt = nil
                    displayed = .none
                }
            }
            return
        }
        let wasVisible = shownAt != nil
        displayed = new
        if !wasVisible {
            // قطرة جديدة: العرض يبدأ مباشرة بالقيمة المستهدفة
            hiddenAt = nil
            shownAt = now
            widthFrom = targetWidth
            widthTo = targetWidth
        }
    }

    private var targetWidth: CGFloat { max(pillHeight, contentWidth + pillPadding * 2) }

    private func retargetWidth() {
        let now = Date()
        let ws = Spring(duration: 0.45, bounce: 0.2).value(target: 1.0, time: now.timeIntervalSince(widthChangedAt))
        widthFrom = widthFrom + (widthTo - widthFrom) * ws
        widthTo = targetWidth
        widthChangedAt = now
    }

    // MARK: - ألوان ونصوص الحالة

    private var iconColor: Color {
        switch displayed {
        case .syncing:  return .white
        case .success:  return .green
        case .failed:   return .orange
        case .offline:  return .red
        case .none:     return .clear
        }
    }

    private var iconName: String {
        switch displayed {
        case .syncing:  return "arrow.triangle.2.circlepath"
        case .success:  return "checkmark.circle.fill"
        case .failed:   return "exclamationmark.triangle.fill"
        case .offline:  return "wifi.slash"
        case .none:     return "circle"
        }
    }

    private var notifText: String {
        switch displayed {
        case .syncing:          return "جارٍ المزامنة..."
        case .success(let msg): return msg
        case .failed(let msg):  return msg
        case .offline:          return "لا يوجد اتصال"
        case .none:             return ""
        }
    }

    // MARK: - أدوات رياضية

    private func clamp(_ x: Double) -> Double { min(1, max(0, x)) }
    private func lerp(_ a: CGFloat, _ b: CGFloat, _ t: Double) -> CGFloat { a + (b - a) * CGFloat(t) }
    private func easeIn(_ t: Double) -> Double { t * t * t }
    private func easeInOut(_ t: Double) -> Double { t < 0.5 ? 4 * t * t * t : 1 - pow(-2 * t + 2, 3) / 2 }
}

// MARK: - Sync Banner (Bridge: DataService → IslandManager)

struct SyncBanner: View {
    @Environment(DataService.self) private var data

    var body: some View {
        Color.clear
            .frame(width: 0, height: 0)
            // initial: التحميل الأول يبدأ قبل ظهور الواجهة، فيجب التقاط حالة المزامنة الجارية
            .onChange(of: data.syncStatus, initial: true) { _, new in
                switch new {
                case .syncing:
                    IslandManager.shared.show(.syncing, autoDismiss: 60)
                case .success:
                    IslandManager.shared.show(.success("تمت المزامنة"), autoDismiss: 2.5)
                case .failure:
                    IslandManager.shared.show(.failed("تعذّرت المزامنة"), autoDismiss: 3)
                case .idle:
                    IslandManager.shared.show(.none)
                }
            }
    }
}

// MARK: - سحب للتحديث بلا مؤشر النظام

extension View {
    /// سحب للتحديث يعيد فوراً فيختفي مؤشر النظام، ويُترك عرض التقدم لقطرة الجزيرة وحدها
    func islandRefreshable(_ action: @escaping @Sendable () async -> Void) -> some View {
        refreshable {
            Task { await action() }
        }
    }
}
