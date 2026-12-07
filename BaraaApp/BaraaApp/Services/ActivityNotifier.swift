import Foundation
import UserNotifications
import BackgroundTasks

// MARK: - إشعارات الإدخالات الجديدة
// يُشعر الحساب فور إدخال تنفيذ أو زيارة جودة — لفرقه المسندة إليه فقط.
// مسارات الوصول:
//  ١) التطبيق مفتوح: فحص صامت كل ٣٠ ثانية (RootView) + بعد كل تحديث للبيانات
//  ٢) التطبيق في الخلفية: Background App Refresh (توقيته بيد النظام)
//  ٣) إشعار فوري من الخادم عبر FCM إن فُعّل (PushNotifications) — يُغني عن الإشعارات المحلية

/// إدخال جديد يستحق الإشعار
struct ActivityEvent: Equatable, Sendable {
    enum Kind: String, Sendable {
        case execution
        case visit
    }

    let kind: Kind
    let team: String
    let title: String
    let body: String
    /// معرّف ثابت للإدخال (يمنع تكرار الإشعار نفسه)
    let id: String
}

@MainActor
final class ActivityNotifier {
    static let shared = ActivityNotifier()

    /// معرّف مهمة تحديث الخلفية — مسجّل في BGTaskSchedulerPermittedIdentifiers بـ Info.plist
    static let refreshTaskID = "com.baraa.app.activity-refresh"
    /// فترة الفحص الصامت أثناء فتح التطبيق
    static let pollInterval: Duration = .seconds(30)
    /// أكثر من هذا العدد في دفعة واحدة يُجمع في إشعار ملخّص بدل سيل من الإشعارات
    static let maxIndividualNotifications = 4

    private let defaults = UserDefaults.standard
    private let identifierPrefix = "baraa.activity."

    private init() {}

    // MARK: - المعالجة

    /// يقارن الصفوف بآخر ما رآه الحساب ويُشعر بالجديد ضمن فرقه فقط.
    /// أول تشغيل لحساب على الجهاز يحفظ نقطة البداية دون إشعارات (لا سيل من السجلات القديمة).
    func process(execution: [ExecutionRow], quality: [QualityRow], user: AppUser?) async {
        guard let user, !execution.isEmpty else { return }

        let execKey = watermarkKey(.execution, user: user)
        let visitKey = watermarkKey(.visit, user: user)
        let result = Self.newEvents(
            execution: execution,
            quality: quality,
            allowedTeams: user.allowedTeamNames,
            execSince: defaults.object(forKey: execKey) as? Date,
            visitSince: defaults.object(forKey: visitKey) as? Date
        )
        if let mark = result.execMark { defaults.set(mark, forKey: execKey) }
        if let mark = result.visitMark { defaults.set(mark, forKey: visitKey) }

        guard !result.events.isEmpty else { return }
        // الإشعار الفوري من الخادم يصل قبل الفحص المحلي — تجنّب التكرار
        guard !PushNotifications.shared.isActive else { return }
        await post(result.events)
    }

    /// فحص الخلفية: قد يبدأ النظام التطبيق خصيصاً لهذه المهمة فلا تكون الإعدادات محمّلة بعد،
    /// وفرق المراحل (نطاق المستشار) تُقرأ منها — بدونها لا يُرسل شيء حتى لا يُشعر خارج الصلاحية.
    func runBackgroundCheck(data: DataService, auth: AuthService) async {
        guard auth.currentUser != nil else { return }
        if !auth.isReady {
            guard await data.fetchConfig() else { return }
        }
        guard await data.pollForUpdates() else { return }
        await process(execution: data.executionRows, quality: data.qualityRows, user: auth.currentUser)
    }

    /// يُستدعى عند تغيّر الحساب: الخروج يزيل إشعارات الحساب السابق من مركز الإشعارات
    /// (قد تحوي بيانات فرق لا يملك الحساب التالي صلاحيتها)
    func userDidChange(_ user: AppUser?) async {
        if user == nil {
            let center = UNUserNotificationCenter.current()
            let delivered = await center.deliveredNotifications()
            let ids = delivered.map(\.request.identifier).filter { $0.hasPrefix(identifierPrefix) }
            center.removeDeliveredNotifications(withIdentifiers: ids)
        }
        await PushNotifications.shared.syncTopics(for: user)
    }

    // MARK: - تحديد الجديد (دالة خالصة قابلة للاختبار)

    struct Detection {
        let events: [ActivityEvent]
        /// العلامات الجديدة لآخر ما رُئي (nil = لا تغيير)
        let execMark: Date?
        let visitMark: Date?
    }

    /// - Parameters:
    ///   - allowedTeams: فرق الحساب — nil = كل الفرق (المشرف)
    ///   - execSince/visitSince: آخر طابع زمني رآه الحساب — nil = أول تشغيل (تُحفظ البداية بلا إشعارات)
    static func newEvents(
        execution: [ExecutionRow],
        quality: [QualityRow],
        allowedTeams: Set<String>?,
        execSince: Date?,
        visitSince: Date?
    ) -> Detection {
        // العلامة تتقدّم بكل الصفوف (حتى خارج الصلاحية) حتى لا يُعاد فحصها لاحقاً
        let execDated = execution.compactMap { row in row.date.map { (row, $0) } }
        let visitDated = quality.compactMap { row -> (QualityRow, Date)? in
            let d = DataService.parseDate(row.timestamp)
            return d == .distantPast ? nil : (row, d)
        }
        let execMax = execDated.map(\.1).max()
        let visitMax = visitDated.map(\.1).max()

        func inScope(_ team: String) -> Bool { allowedTeams?.contains(team) ?? true }

        var events: [ActivityEvent] = []
        if let since = execSince {
            events += execDated
                .filter { $0.1 > since && inScope($0.0.team) }
                .sorted { $0.1 < $1.1 }
                .map { executionEvent($0.0) }
        }
        if let since = visitSince {
            events += visitDated
                .filter { $0.1 > since && inScope($0.0.team) }
                .sorted { $0.1 < $1.1 }
                .map { visitEvent($0.0) }
        }

        return Detection(
            events: events,
            execMark: advance(execSince, to: execMax),
            visitMark: advance(visitSince, to: visitMax)
        )
    }

    /// العلامة لا ترجع للخلف أبداً (حذف صفوف أو بيانات مخزّنة أقدم لا يعيد الإشعارات)
    private static func advance(_ current: Date?, to latest: Date?) -> Date? {
        guard let latest else { return nil }
        guard let current else { return latest }
        return latest > current ? latest : nil
    }

    // MARK: - صياغة الإشعارات

    static func executionEvent(_ row: ExecutionRow) -> ActivityEvent {
        var body = "بطاقة «\(row.card)»"
        if !row.executor.isEmpty { body += " — \(row.executor)" }
        if row.executed && row.beneficiaries > 0 {
            body += " · \(row.beneficiaries.arabicDigits) مستفيد"
        }
        return ActivityEvent(
            kind: .execution,
            team: row.team,
            title: row.executed ? "تنفيذ جديد · فريق \(row.team)" : "تقرير عدم تنفيذ · فريق \(row.team)",
            body: body,
            id: "exec|\(row.timestamp)|\(row.team)|\(row.card)"
        )
    }

    static func visitEvent(_ row: QualityRow) -> ActivityEvent {
        var body = row.activityName.isEmpty ? "زيارة ميدانية" : "«\(row.activityName)»"
        if !row.evaluator.isEmpty { body += " — المقيّم: \(row.evaluator)" }
        if DataService.countsInQualityStats(row), row.avgScore.isFinite {
            body += " · المتوسط \(row.avgScore.formatted1)/١٠"
        }
        return ActivityEvent(
            kind: .visit,
            team: row.team,
            title: "زيارة جودة جديدة · فريق \(row.team)",
            body: body,
            id: "visit|\(row.timestamp)|\(row.team)|\(row.evaluator)"
        )
    }

    // MARK: - الإرسال

    private func post(_ events: [ActivityEvent]) async {
        let center = UNUserNotificationCenter.current()
        let status = await center.notificationSettings().authorizationStatus
        guard status == .authorized || status == .provisional || status == .ephemeral else { return }

        if events.count > Self.maxIndividualNotifications {
            let execCount = events.filter { $0.kind == .execution }.count
            let visitCount = events.count - execCount
            var parts: [String] = []
            if execCount > 0 { parts.append("تنفيذ: \(execCount.arabicDigits)") }
            if visitCount > 0 { parts.append("زيارات جودة: \(visitCount.arabicDigits)") }
            let teams = Array(Set(events.map(\.team))).sorted()

            let content = UNMutableNotificationContent()
            content.title = "\(events.count.arabicDigits) إدخالات جديدة لفرقك"
            content.body = parts.joined(separator: " · ") + "\n" + teams.map { "فريق \($0)" }.joined(separator: "، ")
            content.sound = .default
            content.threadIdentifier = "baraa.activity"
            let id = identifierPrefix + "summary." + (events.last?.id ?? UUID().uuidString)
            try? await center.add(UNNotificationRequest(identifier: id, content: content, trigger: nil))
            return
        }

        for event in events {
            let content = UNMutableNotificationContent()
            content.title = event.title
            content.body = event.body
            content.sound = .default
            // تجميع إشعارات كل فريق معاً في مركز الإشعارات
            content.threadIdentifier = "baraa.team.\(event.team)"
            content.userInfo = ["team": event.team, "kind": event.kind.rawValue]
            try? await center.add(UNNotificationRequest(
                identifier: identifierPrefix + event.id, content: content, trigger: nil))
        }
    }

    // MARK: - جدولة تحديث الخلفية

    /// يطلب من النظام فحصاً في الخلفية بعد ١٥ دقيقة على الأقل (النظام يحدد التوقيت الفعلي)
    static func scheduleBackgroundRefresh() {
        let request = BGAppRefreshTaskRequest(identifier: refreshTaskID)
        request.earliestBeginDate = Date(timeIntervalSinceNow: 15 * 60)
        do {
            try BGTaskScheduler.shared.submit(request)
        } catch {
            print("⚠️ [Activity] تعذّرت جدولة تحديث الخلفية: \(error.localizedDescription)")
        }
    }

    private func watermarkKey(_ kind: ActivityEvent.Kind, user: AppUser) -> String {
        "baraa_activity_seen_\(kind.rawValue)_\(user.username)"
    }
}
