import SwiftUI

// MARK: - Assistant Orb Motion (مقترح قيد المراجعة)
/// مقترح حركات أيقونة المساعد المبنية على "النقطة" ومسارات الحركة (motion paths).
/// ⚠️ غير مستخدم في التطبيق بعد — للعرض والمراجعة قبل اعتماده بدل AssistantOrb.
///
/// إطار واحد "نقي" يُرسم بدلالة الزمن فقط، ليُعرض حياً عبر TimelineView أو يُصدَّر إطاراً إطاراً.
///
/// الحالات:
/// - السكون: كل ٤٫٥ ث تقفز النقطة قفزة قوسية (تمدّد في الهواء وانضغاط عند الهبوط).
/// - التفكير: تنطلق النقطة في مدار حلزوني حول الشعار بذيل مذنّب، ثم تستقر وتعيد.
/// - الاحتفال (وصول إجابة/لمسة): دورة واسعة سريعة بذيل أطول، ثم هبوط بموجة دائرية وشرارات ونبضة.
struct AssistantOrbFrame: View {
    var size: CGFloat
    /// الزمن الجاري بالثواني
    var time: TimeInterval
    var isThinking: Bool
    /// الزمن المنقضي منذ بدء الاحتفال — nil إن لم يكن جارياً
    var celebration: TimeInterval? = nil

    static let flightDuration: TimeInterval = 0.95
    static let landingDuration: TimeInterval = 0.6
    static var celebrationDuration: TimeInterval { flightDuration + landingDuration }

    private static let idleCycle: TimeInterval = 4.5
    private static let hopDuration: TimeInterval = 0.85
    private static let thinkingCycle: TimeInterval = 1.6
    private static let orbitShare = 0.78   // نسبة الدوران من دورة التفكير (الباقي استقرار)

    var body: some View {
        let logoSide = size * 0.62
        let dot = BaraaAILogoShape.geometry(of: .dot, side: logoSide)
        let m = motion(rest: dot.center, dotSize: dot.size)

        ZStack {
            halo(boost: m.energy)
            disc

            ZStack {
                BaraaAILogoShape(part: .body).fill(style: FillStyle(eoFill: true))
                BaraaAILogoShape(part: .stroke).fill(style: FillStyle(eoFill: true))
                BaraaAILogoShape(part: .band).fill(style: FillStyle(eoFill: true))
                    .overlay { if m.shimmer { bandShimmer } }

                // ذيل المذنّب
                ForEach(m.trail.indices, id: \.self) { i in
                    let g = m.trail[i]
                    Circle()
                        .opacity(g.opacity)
                        .frame(width: g.diameter, height: g.diameter)
                        .offset(x: g.point.x, y: g.point.y)
                }

                // موجة الهبوط
                if let q = m.landing {
                    Circle()
                        .stroke(lineWidth: max(1, dot.size.width * 0.22 * (1 - q)))
                        .frame(width: dot.size.width * (1 + 3.2 * q), height: dot.size.width * (1 + 3.2 * q))
                        .opacity(1 - q)
                        .offset(x: dot.center.x, y: dot.center.y)

                    // شرارات تتطاير من موضع النقطة
                    ForEach(0..<6, id: \.self) { i in
                        let angle = Double(i) / 6 * 2 * .pi - .pi / 2
                        let dist = dot.size.width * 2.6 * easeOut(q)
                        Circle()
                            .frame(width: dot.size.width * 0.32 * (1 - q), height: dot.size.width * 0.32 * (1 - q))
                            .offset(x: dot.center.x + cos(angle) * dist, y: dot.center.y + sin(angle) * dist)
                            .opacity(1 - q)
                    }
                }

                // النقطة نفسها
                Ellipse()
                    .frame(width: dot.size.width * m.stretch.width, height: dot.size.height * m.stretch.height)
                    .offset(x: m.point.x, y: m.point.y)
            }
            .frame(width: logoSide, height: logoSide)
            .foregroundStyle(.white)
            .shadow(color: .black.opacity(0.15), radius: 1.5, y: 1)
            .scaleEffect(1 + 0.025 * sin(time * 1.8))
            .logoOrientation()
        }
        .scaleEffect(m.pop)
        .frame(width: size, height: size)
    }

    // MARK: Motion

    private struct Ghost {
        var point: CGPoint
        var diameter: CGFloat
        var opacity: Double
    }

    private struct Motion {
        var point: CGPoint
        var stretch = CGSize(width: 1, height: 1)
        var trail: [Ghost] = []
        /// تقدّم موجة الهبوط (٠…١) إن كانت جارية
        var landing: Double? = nil
        var pop: CGFloat = 1
        var shimmer = false
        /// شدّة الهالة (٠…١)
        var energy: Double = 0
    }

    private func motion(rest d: CGPoint, dotSize: CGSize) -> Motion {
        // ١) الاحتفال له الأولوية
        if let c = celebration, c < Self.celebrationDuration {
            if c < Self.flightDuration {
                let p = c / Self.flightDuration
                let outer = size * 0.40
                return Motion(
                    point: orbit(easeInOut(p), rest: d, outer: outer),
                    trail: trail(p: p, step: 0.04, count: 8, rest: d, outer: outer, dot: dotSize.width, eased: true),
                    shimmer: true,
                    energy: 1
                )
            }
            let q = (c - Self.flightDuration) / Self.landingDuration
            let wobble = sin(q * .pi * 2) * (1 - q) * 0.35
            return Motion(
                point: d,
                stretch: CGSize(width: 1 + wobble, height: 1 - wobble),
                landing: q,
                pop: 1 + 0.08 * sin(.pi * min(q * 2, 1)),
                energy: 1 - q
            )
        }

        // ٢) التفكير: مدار حلزوني متكرر
        if isThinking {
            let cyc = time.truncatingRemainder(dividingBy: Self.thinkingCycle) / Self.thinkingCycle
            let outer = size * 0.34
            if cyc < Self.orbitShare {
                let p = cyc / Self.orbitShare
                return Motion(
                    point: orbit(easeInOut(p), rest: d, outer: outer),
                    trail: trail(p: p, step: 0.05, count: 6, rest: d, outer: outer, dot: dotSize.width, eased: true),
                    shimmer: true,
                    energy: 0.8
                )
            }
            // استقرار قصير بانضغاط خفيف
            let q = (cyc - Self.orbitShare) / (1 - Self.orbitShare)
            let squash = sin(q * .pi) * 0.22
            return Motion(point: d, stretch: CGSize(width: 1 + squash, height: 1 - squash), shimmer: true, energy: 0.8)
        }

        // ٣) السكون: قفزة قوسية دورية
        let cyc = time.truncatingRemainder(dividingBy: Self.idleCycle)
        guard cyc < Self.hopDuration else { return Motion(point: d) }
        let q = cyc / Self.hopDuration
        if q < 0.8 {
            let f = q / 0.8
            let height = size * 0.13
            // قوس: يرتفع ويميل قليلاً لليمين ثم يعود
            let point = CGPoint(x: d.x + dotSize.width * 0.5 * sin(.pi * f), y: d.y - height * sin(.pi * f))
            let s = 0.16 * sin(.pi * f)
            return Motion(point: point, stretch: CGSize(width: 1 - s * 0.6, height: 1 + s))
        }
        let f = (q - 0.8) / 0.2
        let squash = sin(f * .pi) * 0.3
        return Motion(point: d, stretch: CGSize(width: 1 + squash, height: 1 - squash))
    }

    /// مسار حلزوني يبدأ من موضع النقطة وينتهي عنده: يدور دورة كاملة (مع عقارب الساعة)
    /// ويبتعد عن المركز حتى `outer` في منتصف المسار ثم يعود
    private func orbit(_ p: Double, rest d: CGPoint, outer: CGFloat) -> CGPoint {
        let r0 = hypot(d.x, d.y)
        let theta0 = atan2(d.y, d.x)
        let theta = theta0 + 2 * .pi * p
        let r = r0 + (outer - r0) * sin(.pi * p)
        return CGPoint(x: r * cos(theta), y: r * sin(theta))
    }

    private func trail(p: Double, step: Double, count: Int, rest d: CGPoint, outer: CGFloat, dot: CGFloat, eased: Bool) -> [Ghost] {
        (1...count).compactMap { k in
            let pk = p - Double(k) * step
            guard pk > 0 else { return nil }
            let fraction = Double(k) / Double(count + 1)
            return Ghost(
                point: orbit(eased ? easeInOut(pk) : pk, rest: d, outer: outer),
                diameter: dot * (1 - 0.6 * fraction),
                opacity: 0.6 * (1 - fraction)
            )
        }
    }

    private func easeInOut(_ p: Double) -> Double {
        p < 0.5 ? 4 * p * p * p : 1 - pow(-2 * p + 2, 3) / 2
    }

    private func easeOut(_ p: Double) -> Double {
        1 - pow(1 - p, 3)
    }

    // MARK: Layers

    private func halo(boost: Double) -> some View {
        Circle()
            .fill(
                AngularGradient(
                    colors: [.pulseTeal, .pulseAqua, .glowViolet, .pulseMint, .pulseTeal],
                    center: .center
                )
            )
            .rotationEffect(.degrees((time * 60).truncatingRemainder(dividingBy: 360)))
            .blur(radius: size * 0.16)
            .opacity(0.5 + 0.35 * boost)
            .scaleEffect(1.12 + 0.06 * boost)
    }

    private var disc: some View {
        Circle()
            .fill(PulseGradient.teal.linear)
            .overlay {
                Circle().fill(
                    LinearGradient(colors: [.white.opacity(0.35), .clear], startPoint: .top, endPoint: .center)
                )
            }
            .overlay { Circle().stroke(.white.opacity(0.25), lineWidth: 0.7) }
    }

    /// خط ضوئي يعبر الشريط العرضي
    private var bandShimmer: some View {
        let sweep = (time * 0.9).truncatingRemainder(dividingBy: 1.4) - 0.2
        return BaraaAILogoShape(part: .band)
            .fill(
                LinearGradient(
                    stops: [
                        .init(color: .clear, location: max(0, sweep - 0.18)),
                        .init(color: Color.pulseAqua.opacity(0.7), location: min(max(sweep, 0), 1)),
                        .init(color: .clear, location: min(1, sweep + 0.18)),
                    ],
                    startPoint: .leading,
                    endPoint: .trailing
                )
            )
    }
}

// MARK: - Live preview wrapper

/// غلاف حيّ للمعاينة: المس الأيقونة للاحتفال، وبدّل حالة التفكير من الزر
private struct AssistantOrbMotionDemo: View {
    @State private var thinking = false
    @State private var celebrationStart: Date?

    var body: some View {
        VStack(spacing: 32) {
            TimelineView(.animation) { context in
                let t = context.date.timeIntervalSinceReferenceDate
                let c = celebrationStart.map { context.date.timeIntervalSince($0) }
                AssistantOrbFrame(size: 140, time: t, isThinking: thinking, celebration: c)
            }
            .onTapGesture { celebrationStart = .now }

            Button(thinking ? "إنهاء التفكير (احتفال)" : "بدء التفكير") {
                if thinking { celebrationStart = .now }
                thinking.toggle()
            }
            .buttonStyle(.borderedProminent)
        }
        .padding(40)
    }
}

#Preview("مقترح الحركة") {
    AssistantOrbMotionDemo()
        .environment(\.layoutDirection, .rightToLeft)
}
