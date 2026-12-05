import SwiftUI

// MARK: - Assistant Orb
/// هوية المساعد الذكي البصرية: شعار "ذكاء بارع" داخل دائرة متدرّجة بهالة لونية،
/// تتحرك نقطته على مسارات حركة حسب الحالة (التفاصيل في AssistantOrbFrame):
/// - السكون: حلقة صغيرة دورية تحت الشعار.
/// - التفكير (`isThinking`): مدار حلزوني حول الشعار بذيل مذنّب، وخط ضوئي يعبر الشريط.
/// - وصول الإجابة (انتقال isThinking من true إلى false) أو اللمس: دورة احتفالية واسعة
///   ثم هبوط بموجة دائرية وشرارات ونبضة.
///
/// عند تفعيل "تقليل الحركة" يُعرض الشعار ثابتاً.
struct AssistantOrb: View {
    var size: CGFloat = 64
    /// true أثناء انتظار الإجابة
    var isThinking: Bool = false
    /// يستجيب للّمس بدورة احتفالية وردّ لمسي — للنسخ الكبيرة المستقلة فقط، لا داخل الأزرار
    var interactive: Bool = false

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var celebrationStart: Date?
    @State private var tapCount = 0

    var body: some View {
        TimelineView(.animation(paused: reduceMotion)) { context in
            if reduceMotion {
                // إطار ثابت: النقطة في موضعها، بلا هالة دوّارة
                AssistantOrbFrame(size: size, time: 0, isThinking: false)
            } else {
                AssistantOrbFrame(
                    size: size,
                    time: context.date.timeIntervalSinceReferenceDate,
                    isThinking: isThinking,
                    celebration: celebrationElapsed(at: context.date)
                )
            }
        }
        .frame(width: size, height: size)
        .contentShape(.circle)
        // اللمس يُفعَّل فقط للنسخ التفاعلية؛ غير ذلك تمرّ اللمسة للزر الحاوي
        .gesture(
            TapGesture().onEnded {
                tapCount += 1
                celebrate()
            },
            including: interactive ? .all : .subviews
        )
        .sensoryFeedback(.impact(flexibility: .soft), trigger: tapCount)
        .onChange(of: isThinking) { wasThinking, thinking in
            if wasThinking && !thinking { celebrate() }
        }
        .accessibilityHidden(true) // زخرفي — النص المجاور يكفي لـ VoiceOver
    }

    private func celebrate() {
        guard !reduceMotion else { return }
        celebrationStart = .now
    }

    /// الزمن المنقضي منذ بدء الاحتفال، أو nil إن انتهى
    private func celebrationElapsed(at date: Date) -> TimeInterval? {
        guard let start = celebrationStart else { return nil }
        let elapsed = date.timeIntervalSince(start)
        return elapsed < AssistantOrbFrame.celebrationDuration ? elapsed : nil
    }
}

#Preview {
    VStack(spacing: 40) {
        HStack(spacing: 32) {
            AssistantOrb(size: 96, interactive: true)
            AssistantOrb(size: 96, isThinking: true)
        }
        HStack(spacing: 32) {
            AssistantOrb(size: 52)
            AssistantOrb(size: 30, isThinking: true)
            AssistantOrb(size: 26, isThinking: true)
        }
    }
    .padding(40)
    .environment(\.layoutDirection, .rightToLeft)
}
