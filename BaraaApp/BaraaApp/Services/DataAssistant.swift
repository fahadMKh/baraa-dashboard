import Foundation
import Observation

// MARK: - Snapshot
/// لقطة ثابتة من البيانات بعد تطبيق **صلاحيات الدور + فلتر الفصل/التاريخ** الحاليين.
/// أدوات المساعد تعمل على هذه اللقطة فقط — فيستحيل أن يصل إلى Claude
/// أي رقم خارج نطاق الفلاتر أو صلاحيات المستخدم.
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

    /// الملخص المرسَل مع كل طلب — يعرّف Claude بالنطاق والفترة وأسماء الفرق
    var contextSummary: String {
        let totalBen = exec.reduce(0) { $0 + $1.beneficiaries }
        let scores = quality.map(\.avgScore).filter(\.isFinite)
        let avgQ = scores.isEmpty ? 0 : scores.reduce(0, +) / Double(scores.count)
        let teamNames = teams.map { "\($0.team) (\(StageInfo.shortLabel($0.stage)))" }.joined(separator: "، ")
        return """
        نطاق صلاحيات المستخدم: \(scopeDescription)
        الفترة المحددة في الفلتر: \(periodDescription)
        الإجمالي: \(exec.count) تنفيذ، \(totalBen) مستفيد، \(quality.count) زيارة جودة بمتوسط \(avgQ.oneDecimal)/10
        الفرق: \(teamNames.isEmpty ? "لا توجد" : teamNames)
        """
    }

    /// مفتاح يتغيّر كلما تغيّرت الفلاتر أو البيانات — لبدء محادثة جديدة بلقطة جديدة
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
/// تنفيذ أدوات Claude محلياً. تعريفات الأدوات (الأسماء والمعاملات) موجودة في apps-script.js
/// ضمن ASSISTANT_TOOLS — أي تعديل هنا يجب أن يقابله تعديل هناك.
enum AssistantTools {
    /// مدخلات الأداة كما وصلت من Claude (كائن JSON)
    struct Input {
        let raw: [String: Any]

        func string(_ key: String) -> String? {
            guard let s = raw[key] as? String, !s.trimmingCharacters(in: .whitespaces).isEmpty else { return nil }
            return s
        }
        func int(_ key: String, default value: Int, in range: ClosedRange<Int>) -> Int {
            min(max((raw[key] as? Int) ?? value, range.lowerBound), range.upperBound)
        }
        func bool(_ key: String) -> Bool { (raw[key] as? Bool) ?? false }
    }

    /// وصف قصير يظهر للمستخدم أثناء تنفيذ الأداة
    static func statusLabel(for name: String) -> String {
        switch name {
        case "teamsPerformance": return "يراجع أداء الفرق…"
        case "queryExecutions":  return "يستعلم في سجلات التنفيذ…"
        case "queryQuality":     return "يحلّل زيارات الجودة…"
        default:                 return "يحلّل البيانات…"
        }
    }

    static func run(name: String, input: Input, snapshot: AssistantSnapshot) -> (content: String, isError: Bool) {
        switch name {
        case "teamsPerformance": return (teamsPerformance(input, snapshot), false)
        case "queryExecutions":  return (queryExecutions(input, snapshot), false)
        case "queryQuality":     return (queryQuality(input, snapshot), false)
        default:                 return ("أداة غير معروفة: \(name)", true)
        }
    }

    // MARK: teamsPerformance

    private static func teamsPerformance(_ a: Input, _ snapshot: AssistantSnapshot) -> String {
        var list = snapshot.teams.filter {
            ArabicText.matches($0.team, a.string("team")) && ArabicText.matches($0.stage, a.string("stage"))
        }
        let key: (AssistantSnapshot.TeamSummary) -> Double
        switch a.string("sortBy") {
        case "executions":    key = { Double($0.executed) }
        case "quality":       key = { $0.avgQuality }
        case "beneficiaries": key = { Double($0.beneficiaries) }
        default:              key = { $0.completion }
        }
        let ascending = a.bool("ascending")
        list.sort { ascending ? key($0) < key($1) : key($0) > key($1) }

        guard !list.isEmpty else { return "لا توجد فرق مطابقة ضمن الفلاتر الحالية." }
        let lines = list.prefix(a.int("limit", default: 50, in: 1...50)).enumerated().map { i, t in
            "\(i + 1). \(t.team) (\(StageInfo.shortLabel(t.stage))): منفذ \(t.executed) من \(t.target)، إنجاز \(t.completion.oneDecimal)٪، "
            + "جودة \(t.qualityCount > 0 ? t.avgQuality.oneDecimal + "/10 من \(t.qualityCount) زيارة" : "لا زيارات")، "
            + "مستفيدون \(t.beneficiaries)، بطاقات مختلفة \(t.uniqueCards)"
        }
        return "عدد الفرق المطابقة: \(list.count)\n" + lines.joined(separator: "\n")
    }

    // MARK: queryExecutions

    private static func queryExecutions(_ a: Input, _ snapshot: AssistantSnapshot) -> String {
        let rows = snapshot.exec.filter {
            ArabicText.matches($0.team, a.string("team")) && ArabicText.matches($0.stage, a.string("stage"))
            && ArabicText.matches($0.card, a.string("card")) && ArabicText.matches($0.executor, a.string("executor"))
            && ArabicText.matches($0.region, a.string("region")) && ArabicText.matches($0.placeType, a.string("placeType"))
            && ArabicText.matches($0.method, a.string("method"))
        }
        let total = rows.count
        let beneficiaries = rows.reduce(0) { $0 + $1.beneficiaries }
        var out = "إجمالي التنفيذات المطابقة: \(total)، إجمالي المستفيدين: \(beneficiaries)"
        let groupBy = a.string("groupBy") ?? "none"
        guard total > 0, groupBy != "none" else { return out }

        // الشهر: مفتاح فرز زمني + تسمية عربية
        let monthFmt = Date.FormatStyle.dateTime.year().month(.wide).locale(Locale(identifier: "ar"))
        func key(_ r: ExecutionRow) -> (sort: String, label: String) {
            switch groupBy {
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

        let ascending = a.bool("ascending")
        let byBeneficiaries = a.string("sortBy") == "beneficiaries"
        let sorted = groups.sorted { l, r in
            if groupBy == "month" { return l.key < r.key }   // الأشهر بترتيبها الزمني دائماً
            let lv = byBeneficiaries ? l.value.ben : l.value.count
            let rv = byBeneficiaries ? r.value.ben : r.value.count
            return ascending ? lv < rv : lv > rv
        }
        out += "\nعدد المجموعات: \(groups.count)"
        for (i, g) in sorted.prefix(a.int("limit", default: 20, in: 1...50)).enumerated() {
            out += "\n\(i + 1). \(g.value.label): \(g.value.count) تنفيذ، \(g.value.ben) مستفيد"
        }
        return out
    }

    // MARK: queryQuality

    private static func queryQuality(_ a: Input, _ snapshot: AssistantSnapshot) -> String {
        let rows = snapshot.quality.filter {
            ArabicText.matches($0.team, a.string("team"))
            && ArabicText.matches(snapshot.stageOfTeam[$0.team] ?? "", a.string("stage"))
            && ArabicText.matches($0.evaluator, a.string("evaluator"))
            && ArabicText.matches($0.cardExecutor, a.string("executor"))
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
        let groupBy = a.string("groupBy") ?? "none"
        guard groupBy != "none" else { return out }

        let grouped = Dictionary(grouping: rows) { r -> String in
            let k: String
            switch groupBy {
            case "evaluator": k = r.evaluator
            case "executor":  k = r.cardExecutor
            default:          k = r.team
            }
            let t = k.trimmingCharacters(in: .whitespaces)
            return t.isEmpty ? "غير محدد" : t
        }
        let ascending = a.bool("ascending")
        let sorted = grouped
            .map { (name: $0.key, count: $0.value.count, score: avg($0.value.map(\.avgScore))) }
            .sorted { ascending ? $0.score < $1.score : $0.score > $1.score }
        out += "\nالمجموعات مرتبة \(ascending ? "من الأقل" : "من الأعلى") جودة:"
        for (i, g) in sorted.prefix(a.int("limit", default: 20, in: 1...50)).enumerated() {
            out += "\n\(i + 1). \(g.name): \(g.score.oneDecimal)/10 من \(g.count) زيارة"
        }
        return out
    }
}

// MARK: - Assistant

/// مساعد البحث الذكي — يجيب عن الأسئلة الطبيعية عبر Claude.
/// الطلبات تمر بوسيط Apps Script (?action=askClaude) الذي يحتفظ بمفتاح API ويثبّت النموذج والأدوات،
/// بينما تُنفَّذ الأدوات هنا على لقطة البيانات المفلترة.
@Observable
@MainActor
final class DataAssistant {
    struct Exchange: Identifiable {
        let id = UUID()
        let question: String
        var answer: String = ""
        var failed = false
        /// ما يفعله المساعد الآن (يظهر قبل وصول الإجابة)
        var status: String = "يحلّل السؤال…"
        /// الفترة التي أُجيب السؤال ضمنها — تُعرض حتى لا يُخلَط بين إجابات فلاتر مختلفة
        let period: String
    }

    var exchanges: [Exchange] = []
    var isResponding = false

    /// سجل المحادثة بصيغة Messages API — يُلحَق به فقط (محتوى ردود Claude يُعاد كما هو دون تعديل)
    @ObservationIgnored private var messages: [[String: Any]] = []
    @ObservationIgnored private var snapshot: AssistantSnapshot?
    @ObservationIgnored private var sessionKey = ""
    @ObservationIgnored private var currentTask: Task<Void, Never>?

    /// أقصى عدد جولات أدوات للسؤال الواحد
    private let maxRounds = 8
    /// بعد هذا الطول تبدأ محادثة جديدة (الوسيط يرفض ما يتجاوز ٤٠ رسالة)
    private let maxHistory = 24

    func ask(_ question: String, data: DataService) {
        let q = question.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty, !isResponding else { return }

        // الفلاتر/البيانات تغيّرت → محادثة جديدة بلقطة جديدة (لا تُخلط أرقام فترتين)
        let key = AssistantSnapshot.key(for: data)
        if snapshot == nil || key != sessionKey || messages.count > maxHistory {
            snapshot = AssistantSnapshot(data: data)
            sessionKey = key
            messages.removeAll()
        }
        guard let snapshot else { return }

        let checkpoint = messages.count
        messages.append(["role": "user", "content": q])
        exchanges.append(Exchange(question: q, period: snapshot.periodDescription))
        let index = exchanges.count - 1
        isResponding = true

        currentTask = Task {
            await run(index: index, checkpoint: checkpoint, snapshot: snapshot)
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
        messages.removeAll()
        snapshot = nil
        sessionKey = ""
    }

    // MARK: - Loop

    private func run(index: Int, checkpoint: Int, snapshot: AssistantSnapshot) async {
        defer { if !Task.isCancelled { isResponding = false } }
        do {
            for _ in 0..<maxRounds {
                let message = try await send(context: snapshot.contextSummary)
                try Task.checkCancellation()

                let content = message["content"] as? [[String: Any]] ?? []
                let stopReason = message["stop_reason"] as? String
                messages.append(["role": "assistant", "content": content])

                if stopReason == "tool_use" {
                    let uses = content.filter { $0["type"] as? String == "tool_use" }
                    if let first = uses.first?["name"] as? String {
                        update(index) { $0.status = AssistantTools.statusLabel(for: first) }
                    }
                    // كل نتائج الأدوات في رسالة مستخدم واحدة
                    let results: [[String: Any]] = uses.map { use in
                        let result = AssistantTools.run(
                            name: use["name"] as? String ?? "",
                            input: .init(raw: use["input"] as? [String: Any] ?? [:]),
                            snapshot: snapshot
                        )
                        return [
                            "type": "tool_result",
                            "tool_use_id": use["id"] as? String ?? "",
                            "content": result.content,
                            "is_error": result.isError,
                        ]
                    }
                    messages.append(["role": "user", "content": results])
                    update(index) { $0.status = "يصوغ الإجابة…" }
                    continue
                }

                if stopReason == "refusal" {
                    fail(index, "تعذّرت الإجابة عن هذا السؤال. جرّب صياغة أخرى.", checkpoint: checkpoint)
                    return
                }

                let text = content
                    .compactMap { $0["type"] as? String == "text" ? $0["text"] as? String : nil }
                    .joined()
                    .trimmingCharacters(in: .whitespacesAndNewlines)
                update(index) { $0.answer = text.isEmpty ? "لم أتمكن من صياغة إجابة. جرّب صياغة أخرى." : text }
                return
            }
            fail(index, "السؤال يحتاج خطوات تحليل أكثر من المسموح. جرّب تقسيمه إلى أسئلة أبسط.", checkpoint: checkpoint)
        } catch {
            if Task.isCancelled || (error as? URLError)?.code == .cancelled || error is CancellationError {
                rollback(to: checkpoint)
                update(index) { $0.failed = true; $0.answer = "أُوقفت الإجابة." }
            } else {
                fail(index, Self.message(for: error), checkpoint: checkpoint)
            }
        }
    }

    private func send(context: String) async throws -> [String: Any] {
        guard let url = URL(string: "\(AppConfig.scriptURL)?action=askClaude") else {
            throw AssistantError.notDeployed
        }
        var request = URLRequest(url: url, timeoutInterval: 120)
        request.httpMethod = "POST"
        // text/plain يتجنّب مشكلات Apps Script مع application/json؛ المحتوى JSON على أي حال
        request.setValue("text/plain;charset=utf-8", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject: ["context": context, "messages": messages])

        // Apps Script يردّ بتحويل 302 تتبعه URLSession تلقائياً (GET) لجلب النتيجة
        let (data, _) = try await URLSession.shared.data(for: request)
        guard let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw AssistantError.notDeployed
        }
        switch json["status"] as? String {
        case "ok":
            guard let message = json["message"] as? [String: Any] else { throw AssistantError.notDeployed }
            return message
        case "unknown_action":
            throw AssistantError.notDeployed
        default:
            throw AssistantError.server(code: json["code"] as? String ?? "", httpStatus: json["httpStatus"] as? Int ?? 0)
        }
    }

    // MARK: - Helpers

    private func update(_ index: Int, _ change: (inout Exchange) -> Void) {
        guard exchanges.indices.contains(index) else { return }
        change(&exchanges[index])
    }

    /// يحذف الجولة الفاشلة من ذيل السجل فقط (السابق لا يُمس) ليبقى السجل صالحاً للسؤال التالي
    private func rollback(to checkpoint: Int) {
        if messages.count > checkpoint { messages.removeSubrange(checkpoint...) }
    }

    private func fail(_ index: Int, _ text: String, checkpoint: Int) {
        rollback(to: checkpoint)
        update(index) { $0.failed = true; $0.answer = text }
    }

    private enum AssistantError: Error {
        case notDeployed
        case server(code: String, httpStatus: Int)
    }

    private static func message(for error: Error) -> String {
        if error is URLError {
            return "تعذّر الاتصال بالمساعد. تحقّق من اتصال الإنترنت وحاول مجدداً."
        }
        switch error as? AssistantError {
        case .notDeployed:
            return "المساعد الذكي غير مُفعَّل بعد على الخادم."
        case .server(code: "no_key", _):
            return "المساعد الذكي غير مُهيّأ بعد (مفتاح Claude غير مضبوط)."
        case .server(_, httpStatus: 429), .server(_, httpStatus: 529):
            return "المساعد مشغول حالياً، حاول بعد لحظات."
        case .server(_, httpStatus: 401):
            return "مفتاح Claude غير صالح. راجع إعدادات الخادم."
        default:
            return "تعذّر الحصول على إجابة. حاول مجدداً."
        }
    }
}
