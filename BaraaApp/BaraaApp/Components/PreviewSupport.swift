#if DEBUG
import SwiftUI

// MARK: - بيانات المعاينة (Previews فقط — لا تدخل في نسخة الإصدار)
extension DataService {
    /// خدمة بيانات مملوءة ببيانات تجريبية واقعية لمعاينة الشاشات دون اتصال
    static var preview: DataService {
        let service = DataService()
        service.selectedSemesters = []
        let methods = ["حلقة نقاش", "ورشة عمل", "مسابقة", "عرض تقديمي"]
        let cards = ["التعاون", "الأمانة", "الإتقان", "المبادرة", "الحوار", "الانضباط", "الإبداع"]
        let executors = ["محمد", "عبدالله", "خالد", "سعد", "فيصل"]
        let base = Calendar(identifier: .gregorian).date(from: DateComponents(year: 2025, month: 8, day: 3)) ?? .now

        var exec: [ExecutionRow] = []
        var qual: [QualityRow] = []
        for (stage, teams) in AppConfig.teams {
            for (t, team) in teams.enumerated() {
                // عدد تنفيذ متفاوت لكل فريق (فريق واحد بلا تنفيذ لإظهار حالة "تحتاج تحفيزاً")
                let count = t == teams.count - 1 ? 0 : 3 + (t * 2) % 9
                for i in 0..<count {
                    let date = Calendar.current.date(byAdding: .day, value: i * 5 + t, to: base) ?? base
                    let stamp = date.formatted(.iso8601.year().month().day().dateSeparator(.dash))
                    exec.append(ExecutionRow(
                        timestamp: stamp, executed: true, stage: stage, team: team,
                        card: cards[(i + t) % cards.count], method: methods[i % methods.count],
                        executor: executors[(i + t) % executors.count], duration: "٤٥ دقيقة",
                        hijriDate: "", region: "الرياض", placeType: "مدرسة",
                        beneficiaries: 15 + (i * 7) % 30,
                        executorRating: "", contentRating: "", interactionRating: "",
                        notes: i == 0 ? "تفاعل ممتاز من الطلاب" : "", evalMethod: "",
                        semesterId: "1447-1", date: date))
                }
                for v in 0..<2 where count > 0 {
                    let score = 6.0 + Double((t + v) % 4)
                    qual.append(QualityRow(
                        timestamp: "", evaluator: "المشرف", visitDate: "1447/03/\(10 + v)",
                        team: team, teamLeader: "", activityName: "زيارة ميدانية",
                        duration: "", participantEngagement: score, executorComprehension: score + 0.5,
                        contentCompliance: min(score + 1, 10), evalCompliance: score - 0.5,
                        deficiencyReasons: "", generalNotes: "", cardExecutor: "",
                        visitPeriod: "", visitStatus: "نعم", semesterId: "1447-1"))
                }
            }
        }
        service.executionRows = exec
        service.qualityRows = qual
        service.lastUpdated = .now
        return service
    }
}

extension AuthService {
    /// جلسة مشرف للمعاينة
    static var preview: AuthService {
        let auth = AuthService()
        auth.currentUser = AppUser(name: "المشرف", username: "preview", passwordHash: "",
                                   role: .admin, team: nil, stage: nil)
        auth.isReady = true
        return auth
    }
}

extension View {
    /// البيئة الكاملة للمعاينة: خدمات + RTL + العربية
    func previewEnvironment() -> some View {
        self
            .environment(DataService.preview)
            .environment(AuthService.preview)
            .environment(\.layoutDirection, .rightToLeft)
            .environment(\.locale, AppLocale.arabic)
    }
}

// MARK: - معاينات الشاشة الرئيسية
#Preview("فاتح") {
    ContentView().previewEnvironment()
}

#Preview("داكن") {
    ContentView().previewEnvironment()
        .preferredColorScheme(.dark)
}

#Preview("نص كبير جداً") {
    ContentView().previewEnvironment()
        .environment(\.dynamicTypeSize, .accessibility2)
}

#Preview("iPad", traits: .landscapeLeft) {
    ContentView().previewEnvironment()
}

#Preview("ورقة الفلترة") {
    Color.clear
        .sheet(isPresented: .constant(true)) { FilterSheet() }
        .previewEnvironment()
}

#Preview("تسجيل الدخول — داكن") {
    LoginView().previewEnvironment()
        .preferredColorScheme(.dark)
}
#endif
