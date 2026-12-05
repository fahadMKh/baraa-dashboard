import Foundation
import FoundationModels
import Observation

// MARK: - Snapshot
/// لقطة ثابتة من البيانات بعد تطبيق **صلاحيات الدور + فلتر الفصل/التاريخ** الحاليين.
/// الأدوات تعمل خارج MainActor، لذا تُمرَّر لها هذه اللقطة بدلاً من DataService نفسه —
/// وبذلك يستحيل أن يرى النموذج بيانات خارج نطاق الفلاتر أو صلاحيات المستخدم.
struct AssistantSnapshot: Sendable {
    struct TeamSummary: Sendable {
        let team: String
        let stage: String
        let executed: Int
        let target: Int
        let completion: Double
        let avgQuality: Double
        let qualityCount: Int
        let beneficiaries: Int
        let uniqueCards: Int
    }

    /// صفوف التنفيذ المنفّذة فقط
    let exec: [ExecutionRow]
    /// زيارات الجودة المحتسبة في الإحصائيات فقط
    let quality: [QualityRow]
    let teams: [TeamSummary]
    /// الفريق → المرحلة (لزيارات الجودة التي لا تحمل المرحلة)
    let stageOfTeam: [String: String]
    let periodDescription: String
    let scopeDescription: String

    @MainActor
    init(data: DataService) {
        exec = data.executionRecords(applyingFilters: true).filter(\.executed)
        quality = data.qualityRecords(applyingFilters: true).filter(DataService.countsInQualityStats)

        let stages = data.visibleStages
        teams = stages
            .flatMap { data.teamStats(for: $0) }
            .filter { data.roleTeamFilter == nil || $0.team == data.roleTeamFilter }
            .map {
                TeamSummary(team: $0.team, stage: $0.stage, executed: $0.totalExecuted, target: $0.target,
                            completion: $0.completionRate, avgQuality: $0.avgQuality,
                            qualityCount: $0.qualityCount, beneficiaries: $0.beneficiaries,
                            uniqueCards: $0.uniqueCards)
            }

        var map: [String: String] = [:]
        for stage in stages {
            for team in AppConfig.teams[stage] ?? [] { map[team] = stage }
        }
        stageOfTeam = map

        periodDescription = data.dateRangeDescription()
        if let team = data.roleTeamFilter {
            scopeDescription = "فريق \(team) فقط"
        } else if let stage = data.roleStageFilter {
            scopeDescription = StageInfo.fullLabel(stage) + " فقط"
        } else {
            scopeDescription = "جميع المراحل والفرق"
        }
    }

    /// مفتاح يتغيّر كلما تغيّرت الفلاتر أو البيانات — لإعادة بناء جلسة النموذج
    @MainActor
    static func key(for data: DataService) -> String {
        [
            data.selectedSemesters.sorted().joined(separator: ","),
            data.dateFrom?.timeIntervalSince1970.description ?? "-",
            data.dateTo?.timeIntervalSince1970.description ?? "-",
            data.roleTeamFilter ?? "-",
            data.roleStageFilter ?? "-",
            data.lastUpdated?.timeIntervalSince1970.description ?? "-",
            "\(data.executionRows.count)|\(data.qualityRows.count)",
        ].joined(separator: "|")
    }
}

// MARK: - Arabic matching
/// مطابقة نصية متسامحة مع اختلافات الكتابة العربية (الهمزات، التاء المربوطة، الألف المقصورة، التشكيل)
nonisolated enum ArabicText {
    static func normalize(_ s: String) -> String {
        var t = s.folding(options: [.diacriticInsensitive, .caseInsensitive, .widthInsensitive], locale: nil)
        for (from, to) in [("أ", "ا"), ("إ", "ا"), ("آ", "ا"), ("ة", "ه"), ("ى", "ي"), ("ـ", "")] {
            t = t.replacingOccurrences(of: from, with: to)
        }
        return t.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// كلمات وصفية يكتبها المستخدم/النموذج قبل الاسم ("فريق الإبداع"، "بطاقة التعاون")
    private static let prefixes = ["فريق ", "بطاقه ", "البطاقه ", "المنفذ ", "منفذ ", "المرحله ", "مرحله "]

    /// nil أو نص فارغ = لا قيد
    static func matches(_ value: String, _ query: String?) -> Bool {
        guard let query, !query.trimmingCharacters(in: .whitespaces).isEmpty else { return true }
        var q = normalize(query)
        for p in prefixes where q.hasPrefix(p) { q = String(q.dropFirst(p.count)) }
        let v = normalize(value)
        guard !v.isEmpty, !q.isEmpty else { return false }
        return v.contains(q) || (v.count >= 3 && q.contains(v))
    }
}

private extension Double {
    var oneDecimal: String { String(format: "%.1f", self) }
}

// MARK: - Tools

/// أداء الفرق: المنفّذ مقابل المستهدف، الإنجاز، الجودة، المستفيدون
struct TeamsPerformanceTool: Tool {
    let snapshot: AssistantSnapshot
    let name = "teamsPerformance"
    let description = "يعرض أداء الفرق: البطاقات المنفذة، المستهدف، نسبة الإنجاز، متوسط الجودة من ١٠، عدد المستفيدين. استخدمه لأسئلة الترتيب والمقارنة بين الفرق والمراحل."

    @Generable
    struct Arguments {
        @Guide(description: "اسم الفريق للتصفية، أو اتركه فارغاً لكل الفرق")
        var team: String?
        @Guide(description: "المرحلة: المتوسطة أو الثانوية، أو فارغ للكل")
        var stage: String?
        @Guide(description: "حقل الترتيب", .anyOf(["completion", "executions", "quality", "beneficiaries"]))
        var sortBy: String
        @Guide(description: "عدد الفرق المطلوب", .range(1...30))
        var limit: Int
    }

    func call(arguments: Arguments) async throws -> String {
        var list = snapshot.teams.filter {
            ArabicText.matches($0.team, arguments.team) && ArabicText.matches($0.stage, arguments.stage)
        }
        switch arguments.sortBy {
        case "executions":    list.sort { $0.executed > $1.executed }
        case "quality":       list.sort { $0.avgQuality > $1.avgQuality }
        case "beneficiaries": list.sort { $0.beneficiaries > $1.beneficiaries }
        default:              list.sort { $0.completion > $1.completion }
        }
        guard !list.isEmpty else { return "لا توجد فرق مطابقة ضمن الفلاتر الحالية." }
        let lines = list.prefix(arguments.limit).enumerated().map { i, t in
            "\(i + 1). \(t.team) (\(StageInfo.shortLabel(t.stage))): منفذ \(t.executed) من \(t.target)، إنجاز \(t.completion.oneDecimal)٪، "
            + "جودة \(t.qualityCount > 0 ? t.avgQuality.oneDecimal + "/10 من \(t.qualityCount) زيارة" : "لا زيارات")، "
            + "مستفيدون \(t.beneficiaries)، بطاقات مختلفة \(t.uniqueCards)"
        }
        return "عدد الفرق المطابقة: \(list.count)\n" + lines.joined(separator: "\n")
    }
}

/// استعلام مرن على سجلات التنفيذ مع تجميع
struct ExecutionsQueryTool: Tool {
    let snapshot: AssistantSnapshot
    let name = "queryExecutions"
    let description = "يعدّ تنفيذات البطاقات والمستفيدين مع تصفية اختيارية (فريق، مرحلة، بطاقة، منفذ، منطقة، نوع المكان، طريقة التنفيذ) وتجميع اختياري. استخدمه لأسئلة: كم، أكثر، أقل، من نفّذ، أين، متى."

    @Generable
    struct Arguments {
        @Guide(description: "اسم الفريق أو جزء منه، أو فارغ")
        var team: String?
        @Guide(description: "المرحلة: المتوسطة أو الثانوية، أو فارغ")
        var stage: String?
        @Guide(description: "اسم البطاقة أو جزء منه، أو فارغ")
        var card: String?
        @Guide(description: "اسم المنفذ أو جزء منه، أو فارغ")
        var executor: String?
        @Guide(description: "المنطقة أو جزء منها، أو فارغ")
        var region: String?
        @Guide(description: "نوع المكان أو جزء منه، أو فارغ")
        var placeType: String?
        @Guide(description: "طريقة التنفيذ أو جزء منها، أو فارغ")
        var method: String?
        @Guide(description: "التجميع حسب", .anyOf(["none", "team", "stage", "card", "executor", "region", "placeType", "method", "month"]))
        var groupBy: String
        @Guide(description: "ترتيب المجموعات حسب", .anyOf(["executions", "beneficiaries"]))
        var sortBy: String
        @Guide(description: "عدد المجموعات المطلوبة", .range(1...20))
        var limit: Int
    }

    func call(arguments a: Arguments) async throws -> String {
        let rows = snapshot.exec.filter {
            ArabicText.matches($0.team, a.team) && ArabicText.matches($0.stage, a.stage)
            && ArabicText.matches($0.card, a.card) && ArabicText.matches($0.executor, a.executor)
            && ArabicText.matches($0.region, a.region) && ArabicText.matches($0.placeType, a.placeType)
            && ArabicText.matches($0.method, a.method)
        }
        let total = rows.count
        let beneficiaries = rows.reduce(0) { $0 + $1.beneficiaries }
        var out = "إجمالي التنفيذات المطابقة: \(total)، إجمالي المستفيدين: \(beneficiaries)"
        guard total > 0, a.groupBy != "none" else { return out }

        // الشهر: مفتاح فرز زمني + تسمية عربية
        let monthFmt = Date.FormatStyle.dateTime.year().month(.wide).locale(Locale(identifier: "ar"))
        func key(_ r: ExecutionRow) -> (sort: String, label: String) {
            switch a.groupBy {
            case "team":      return (r.team, r.team)
            case "stage":     return (r.stage, StageInfo.fullLabel(r.stage))
            case "card":      return (r.card, r.card)
            case "executor":  return (r.executor, r.executor)
            case "region":    return (r.region, r.region)
            case "placeType": return (r.placeType, r.placeType)
            case "method":    return (r.method, r.method)
            default:
                guard let d = r.date else { return ("~", "غير محدد") }
                let c = Calendar(identifier: .gregorian).dateComponents([.year, .month], from: d)
                return (String(format: "%04d-%02d", c.year ?? 0, c.month ?? 0), d.formatted(monthFmt))
            }
        }

        var groups: [String: (label: String, count: Int, ben: Int)] = [:]
        for r in rows {
            let k = key(r)
            let sortKey = k.sort.trimmingCharacters(in: .whitespaces).isEmpty ? "~" : k.sort
            let label = k.label.trimmingCharacters(in: .whitespaces).isEmpty ? "غير محدد" : k.label
            let prev = groups[sortKey] ?? (label, 0, 0)
            groups[sortKey] = (label, prev.count + 1, prev.ben + r.beneficiaries)
        }

        let sorted: [(key: String, value: (label: String, count: Int, ben: Int))]
        if a.groupBy == "month" {
            sorted = groups.sorted { $0.key < $1.key }
        } else if a.sortBy == "beneficiaries" {
            sorted = groups.sorted { $0.value.ben > $1.value.ben }
        } else {
            sorted = groups.sorted { $0.value.count > $1.value.count }
        }
        out += "\nعدد المجموعات: \(groups.count)"
        for (i, g) in sorted.prefix(a.limit).enumerated() {
            out += "\n\(i + 1). \(g.value.label): \(g.value.count) تنفيذ، \(g.value.ben) مستفيد"
        }
        return out
    }
}

/// استعلام على زيارات الجودة
struct QualityQueryTool: Tool {
    let snapshot: AssistantSnapshot
    let name = "queryQuality"
    let description = "يحلّل زيارات تقييم الجودة (الدرجات من ١٠): المتوسط العام ومتوسط كل معيار، مع تصفية اختيارية (فريق، مقيّم، منفذ البطاقة) وتجميع اختياري."

    @Generable
    struct Arguments {
        @Guide(description: "اسم الفريق أو جزء منه، أو فارغ")
        var team: String?
        @Guide(description: "المرحلة: المتوسطة أو الثانوية، أو فارغ")
        var stage: String?
        @Guide(description: "اسم المقيّم أو جزء منه، أو فارغ")
        var evaluator: String?
        @Guide(description: "اسم منفذ البطاقة أو جزء منه، أو فارغ")
        var executor: String?
        @Guide(description: "التجميع حسب", .anyOf(["none", "team", "evaluator", "executor"]))
        var groupBy: String
        @Guide(description: "عدد المجموعات المطلوبة", .range(1...20))
        var limit: Int
    }

    func call(arguments a: Arguments) async throws -> String {
        let rows = snapshot.quality.filter {
            ArabicText.matches($0.team, a.team)
            && ArabicText.matches(snapshot.stageOfTeam[$0.team] ?? "", a.stage)
            && ArabicText.matches($0.evaluator, a.evaluator)
            && ArabicText.matches($0.cardExecutor, a.executor)
        }
        guard !rows.isEmpty else { return "لا توجد زيارات جودة مطابقة ضمن الفلاتر الحالية." }

        func avg(_ values: [Double]) -> Double {
            let v = values.filter(\.isFinite)
            return v.isEmpty ? 0 : v.reduce(0, +) / Double(v.count)
        }
        var out = "عدد الزيارات: \(rows.count)، المتوسط العام: \(avg(rows.map(\.avgScore)).oneDecimal)/10\n"
        out += "تفاعل المشاركين \(avg(rows.map(\.participantEngagement)).oneDecimal)، "
        out += "استيعاب المنفذين \(avg(rows.map(\.executorComprehension)).oneDecimal)، "
        out += "مطابقة المحتوى \(avg(rows.map(\.contentCompliance)).oneDecimal)، "
        out += "مطابقة التقويم \(avg(rows.map(\.evalCompliance)).oneDecimal)"
        guard a.groupBy != "none" else { return out }

        let grouped = Dictionary(grouping: rows) { r -> String in
            let k: String
            switch a.groupBy {
            case "evaluator": k = r.evaluator
            case "executor":  k = r.cardExecutor
            default:          k = r.team
            }
            let t = k.trimmingCharacters(in: .whitespaces)
            return t.isEmpty ? "غير محدد" : t
        }
        let sorted = grouped
            .map { (name: $0.key, count: $0.value.count, score: avg($0.value.map(\.avgScore))) }
            .sorted { $0.score > $1.score }
        out += "\nالمجموعات مرتبة من الأعلى جودة:"
        for (i, g) in sorted.prefix(a.limit).enumerated() {
            out += "\n\(i + 1). \(g.name): \(g.score.oneDecimal)/10 من \(g.count) زيارة"
        }
        return out
    }
}

// MARK: - Assistant

/// مساعد البحث الذكي — يجيب عن الأسئلة الطبيعية عبر نموذج Apple على الجهاز،
/// مستنداً حصراً إلى البيانات المفلترة الحالية (عبر الأدوات أعلاه)
@Observable
@MainActor
final class DataAssistant {
    struct Exchange: Identifiable {
        let id = UUID()
        let question: String
        var answer: String = ""
        var failed = false
        /// الفترة التي أُجيب السؤال ضمنها — تُعرض حتى لا يُخلَط بين إجابات فلاتر مختلفة
        let period: String
    }

    var exchanges: [Exchange] = []
    var isResponding = false

    @ObservationIgnored private var session: LanguageModelSession?
    @ObservationIgnored private var sessionKey = ""
    @ObservationIgnored private var currentTask: Task<Void, Never>?

    private var model: SystemLanguageModel { .default }

    /// سبب عدم التوفر بصياغة مفهومة — nil إن كان النموذج جاهزاً
    var unavailableReason: String? {
        switch model.availability {
        case .available:
            return nil
        case .unavailable(.deviceNotEligible):
            return "هذا الجهاز لا يدعم Apple Intelligence، لذا يعمل البحث بالكلمات فقط."
        case .unavailable(.appleIntelligenceNotEnabled):
            return "فعّل Apple Intelligence من الإعدادات لتتمكن من طرح الأسئلة."
        case .unavailable(.modelNotReady):
            return "يجري تجهيز نموذج Apple Intelligence على الجهاز، حاول لاحقاً."
        case .unavailable:
            return "المساعد الذكي غير متاح حالياً."
        }
    }

    var isAvailable: Bool { unavailableReason == nil }

    func ask(_ question: String, data: DataService) {
        let q = question.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty, isAvailable, !isResponding else { return }

        let snapshot = AssistantSnapshot(data: data)
        let key = AssistantSnapshot.key(for: data)
        // الفلاتر/البيانات تغيّرت → جلسة جديدة بلقطة جديدة (لا تُخلط أرقام فترتين في محادثة واحدة)
        if session == nil || key != sessionKey {
            session = makeSession(snapshot)
            sessionKey = key
        }

        exchanges.append(Exchange(question: q, period: snapshot.periodDescription))
        let index = exchanges.count - 1
        isResponding = true

        currentTask = Task {
            defer { isResponding = false }
            do {
                try await stream(q, into: index)
            } catch let error as LanguageModelSession.GenerationError {
                if case .exceededContextWindowSize = error {
                    // امتلأ سياق المحادثة → نبدأ جلسة جديدة ونعيد السؤال مرة واحدة
                    session = makeSession(snapshot)
                    exchanges[index].answer = ""
                    do { try await stream(q, into: index) } catch { fail(index, error) }
                } else {
                    fail(index, error)
                }
            } catch is CancellationError {
                // أُلغي من المستخدم
            } catch {
                fail(index, error)
            }
        }
    }

    func cancel() {
        currentTask?.cancel()
        currentTask = nil
        isResponding = false
    }

    func reset() {
        cancel()
        exchanges.removeAll()
        session = nil
        sessionKey = ""
    }

    // MARK: - Private

    private func stream(_ question: String, into index: Int) async throws {
        guard let session else { return }
        let stream = session.streamResponse(to: question, options: GenerationOptions(temperature: 0.2))
        for try await partial in stream {
            guard exchanges.indices.contains(index) else { return }
            exchanges[index].answer = partial.content
        }
    }

    private func fail(_ index: Int, _ error: Error) {
        guard exchanges.indices.contains(index) else { return }
        exchanges[index].failed = true
        exchanges[index].answer = Self.message(for: error)
    }

    private static func message(for error: Error) -> String {
        if let e = error as? LanguageModelSession.GenerationError {
            switch e {
            case .unsupportedLanguageOrLocale:
                return "لغة السؤال غير مدعومة حالياً في نموذج الجهاز."
            case .guardrailViolation:
                return "تعذّرت الإجابة عن هذا السؤال. جرّب صياغة أخرى."
            case .rateLimited, .concurrentRequests:
                return "المساعد مشغول حالياً، حاول بعد لحظات."
            case .assetsUnavailable:
                return "نموذج الجهاز غير جاهز حالياً، حاول لاحقاً."
            default:
                break
            }
        }
        return "تعذّر الحصول على إجابة. حاول مجدداً."
    }

    private func makeSession(_ snapshot: AssistantSnapshot) -> LanguageModelSession {
        let totalExec = snapshot.exec.count
        let totalBen = snapshot.exec.reduce(0) { $0 + $1.beneficiaries }
        let scores = snapshot.quality.map(\.avgScore).filter(\.isFinite)
        let avgQ = scores.isEmpty ? 0 : scores.reduce(0, +) / Double(scores.count)
        let teamNames = snapshot.teams.map { "\($0.team) (\(StageInfo.shortLabel($0.stage)))" }.joined(separator: "، ")

        let instructions = """
        أنت مساعد تحليل بيانات لمنصة "بارع" التي تتابع تنفيذ البطاقات التربوية في المدارس وتقييم جودتها.
        أجب دائماً بالعربية الفصحى بإيجاز ودقة، وبالأرقام.
        اعتمد فقط على نتائج الأدوات والملخص أدناه، ولا تخترع أرقاماً أو أسماء. إن لم تجد البيانات فقل ذلك صراحة.
        استخدم الأدوات لأي سؤال يحتاج أرقاماً تفصيلية: teamsPerformance للفرق والإنجاز، queryExecutions للتنفيذات والبطاقات والمنفذين والمناطق والأشهر، queryQuality لزيارات الجودة.
        الجودة درجة من ١٠. نسبة الإنجاز = المنفذ ÷ المستهدف.

        نطاق البيانات المتاح: \(snapshot.scopeDescription).
        الفترة المحددة في الفلتر: \(snapshot.periodDescription). كل الأرقام ضمن هذه الفترة فقط؛ اذكرها إن كان السؤال عن فترة مختلفة.
        ملخص: \(totalExec) تنفيذ، \(totalBen) مستفيد، \(snapshot.quality.count) زيارة جودة بمتوسط \(avgQ.oneDecimal)/10.
        الفرق: \(teamNames.isEmpty ? "لا توجد" : teamNames).
        """

        return LanguageModelSession(
            model: model,
            tools: [
                TeamsPerformanceTool(snapshot: snapshot),
                ExecutionsQueryTool(snapshot: snapshot),
                QualityQueryTool(snapshot: snapshot),
            ],
            instructions: instructions
        )
    }
}
