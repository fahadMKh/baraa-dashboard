import SwiftUI

// MARK: - مصدر السجلات
enum RecordSource: String, CaseIterable, Identifiable {
    case execution = "التنفيذ"
    case quality   = "الجودة"
    var id: Self { self }
}

// MARK: - متصفّح السجلات الأولية
/// أعمق مستوى للبيانات: كل صف كما ورد من جدول Google Sheets، مع بحث وترتيب.
/// يحترم صلاحيات الدور دائماً، ويطبّق فلتر الفصل/التاريخ اختيارياً.
struct RecordsBrowserView: View {
    @Environment(DataService.self) private var data

    @State private var source: RecordSource
    @State private var query: String
    @State private var applyFilters = true
    @State private var newestFirst = true
    /// تقييد ثابت بفريق (عند الوصول من صفحة فريق)
    private let team: String?

    init(source: RecordSource = .execution, team: String? = nil, query: String = "") {
        _source = State(initialValue: source)
        _query = State(initialValue: query)
        self.team = team
    }

    private var trimmedQuery: String {
        query.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    // MARK: سجلات التنفيذ
    private var executionRecords: [ExecutionRow] {
        var rows = data.executionRecords(applyingFilters: applyFilters)
        if let team { rows = rows.filter { $0.team == team } }
        if !trimmedQuery.isEmpty {
            rows = rows.filter { row in
                // البحث في كل خلايا الصف الأصلية (وليس الحقول المعروفة فقط)
                row.raw.contains { $0.localizedStandardContains(trimmedQuery) }
            }
        }
        return rows.sorted {
            let a = $0.date ?? .distantPast, b = $1.date ?? .distantPast
            return newestFirst ? a > b : a < b
        }
    }

    // MARK: سجلات الجودة
    private var qualityRecords: [QualityRow] {
        var rows = data.qualityRecords(applyingFilters: applyFilters)
        if let team { rows = rows.filter { $0.team == team } }
        if !trimmedQuery.isEmpty {
            rows = rows.filter { row in
                row.raw.contains { $0.localizedStandardContains(trimmedQuery) }
            }
        }
        // الترتيب بالتاريخ الهجري الرقمي (محسوب مرة لكل صف وليس في كل مقارنة)
        let keyed = rows.map { ($0, DateUtils.parseHijriDate($0.visitDate)?.numeric ?? 0) }
        return keyed.sorted { newestFirst ? $0.1 > $1.1 : $0.1 < $1.1 }.map(\.0)
    }

    var body: some View {
        List {
            Section {
                Picker("المصدر", selection: $source) {
                    ForEach(RecordSource.allCases) { Text($0.rawValue).tag($0) }
                }
                .pickerStyle(.segmented)
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())
            }

            switch source {
            case .execution: executionSection
            case .quality:   qualitySection
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .background { AppBackground() }
        .navigationTitle(team.map { "سجلات \($0)" } ?? "السجلات الأولية")
        .searchable(text: $query, prompt: "ابحث في كل أعمدة السجل…")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Toggle(isOn: $applyFilters) {
                        Label("تطبيق فلتر الفصل الحالي", systemImage: "line.3.horizontal.decrease.circle")
                    }
                    Picker("الترتيب", selection: $newestFirst) {
                        Label("الأحدث أولاً", systemImage: "arrow.down").tag(true)
                        Label("الأقدم أولاً", systemImage: "arrow.up").tag(false)
                    }
                } label: {
                    Label("خيارات العرض", systemImage: "slider.horizontal.3")
                }
            }
        }
        .refreshable { await data.refresh() }
    }

    // MARK: - أقسام القائمة
    @ViewBuilder
    private var executionSection: some View {
        let rows = executionRecords
        Section {
            if rows.isEmpty {
                ContentUnavailableView("لا توجد سجلات", systemImage: "tablecells",
                                       description: Text(trimmedQuery.isEmpty ? "لا توجد سجلات تنفيذ ضمن النطاق الحالي" : "جرّب كلمات بحث مختلفة"))
            } else {
                ForEach(rows) { row in
                    NavigationLink {
                        ExecutionRecordView(row: row)
                    } label: {
                        ExecutionRecordRow(row: row)
                    }
                }
            }
        } header: {
            recordsHeader(count: rows.count)
        }
    }

    @ViewBuilder
    private var qualitySection: some View {
        let rows = qualityRecords
        Section {
            if rows.isEmpty {
                ContentUnavailableView("لا توجد سجلات", systemImage: "tablecells",
                                       description: Text(trimmedQuery.isEmpty ? "لا توجد زيارات جودة ضمن النطاق الحالي" : "جرّب كلمات بحث مختلفة"))
            } else {
                ForEach(rows) { row in
                    NavigationLink {
                        QualityRecordView(row: row)
                    } label: {
                        QualityRecordRow(row: row)
                    }
                }
            }
        } header: {
            recordsHeader(count: rows.count)
        }
    }

    private func recordsHeader(count: Int) -> some View {
        HStack {
            Text("\(count.arabicFormatted) سجل")
            Spacer()
            Text(applyFilters ? "حسب الفلتر الحالي" : "كل الفصول")
        }
    }
}

// MARK: - صف سجل تنفيذ
struct ExecutionRecordRow: View {
    let row: ExecutionRow

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            VStack(alignment: .leading, spacing: 3) {
                Text(row.card.isEmpty ? "بطاقة غير محددة" : row.card)
                    .font(.subheadline.weight(.semibold))
                Text([row.team, row.executor].filter { !$0.isEmpty }.joined(separator: " · "))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                if !row.method.isEmpty {
                    Text(row.method)
                        .font(.caption2)
                        .foregroundStyle(.tertiary)
                }
            }
            Spacer(minLength: 8)
            VStack(alignment: .trailing, spacing: 4) {
                Text(row.hijriDisplay)
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                if row.executed {
                    if row.beneficiaries > 0 {
                        Label(row.beneficiaries.arabicFormatted, systemImage: "person.2.fill")
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(Color.baraPrimary)
                    }
                } else {
                    StatusChip(text: "لم يُنفَّذ", color: .baraDanger)
                }
            }
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }
}

// MARK: - صف سجل جودة
struct QualityRecordRow: View {
    let row: QualityRow

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            VStack(alignment: .leading, spacing: 3) {
                Text(row.activityName.isEmpty ? "زيارة جودة" : row.activityName)
                    .font(.subheadline.weight(.semibold))
                Text([row.team, row.evaluator].filter { !$0.isEmpty }.joined(separator: " · "))
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            Spacer(minLength: 8)
            VStack(alignment: .trailing, spacing: 4) {
                Text(row.visitDate.withArabicDigits)
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                if DataService.countsInQualityStats(row) {
                    QualityBadge(score: row.avgScore, compact: true)
                } else {
                    StatusChip(text: "غير محتسبة", color: .baraWarning)
                }
            }
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }
}

// MARK: - شارة حالة صغيرة
struct StatusChip: View {
    let text: LocalizedStringKey
    let color: Color

    var body: some View {
        Text(text)
            .font(.caption2.weight(.bold))
            .foregroundStyle(color)
            .padding(.horizontal, 7)
            .padding(.vertical, 2)
            .background(color.opacity(0.14), in: .capsule)
    }
}

// MARK: - تفاصيل سجل تنفيذ
struct ExecutionRecordView: View {
    @Environment(DataService.self) private var data
    let row: ExecutionRow

    var body: some View {
        Form {
            Section("الملخّص") {
                LabeledContent("البطاقة", value: row.card)
                LabeledContent("الفريق", value: row.team)
                LabeledContent("المرحلة", value: row.stage)
                LabeledContent("الحالة") {
                    StatusChip(text: row.executed ? "منفّذة" : "لم تُنفَّذ",
                               color: row.executed ? .baraAccent : .baraDanger)
                }
                LabeledContent("التاريخ الهجري", value: row.hijriDisplay)
                LabeledContent("الفصل", value: semesterLabel(row.semesterId))
                if row.beneficiaries > 0 {
                    LabeledContent("المستفيدون", value: row.beneficiaries.arabicFormatted)
                }
            }

            RawFieldsSection(headers: data.executionHeaders, cells: row.raw)
        }
        .scrollContentBackground(.hidden)
        .background { AppBackground() }
        .navigationTitle(row.card.isEmpty ? "سجل تنفيذ" : row.card)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                ShareLink(item: RawFieldsSection.plainText(headers: data.executionHeaders, cells: row.raw)) {
                    Label("مشاركة السجل", systemImage: "square.and.arrow.up")
                }
            }
        }
    }
}

// MARK: - تفاصيل سجل جودة
struct QualityRecordView: View {
    @Environment(DataService.self) private var data
    let row: QualityRow

    var body: some View {
        Form {
            Section("الملخّص") {
                LabeledContent("الفريق", value: row.team)
                LabeledContent("تاريخ الزيارة", value: row.visitDate.withArabicDigits)
                LabeledContent("الفصل", value: semesterLabel(row.semesterId))
                LabeledContent("المعدّل") {
                    QualityBadge(score: row.avgScore)
                }
                if !DataService.countsInQualityStats(row) {
                    Label("هذه الزيارة غير محتسبة في الإحصائيات (لا توجد درجة تفاعل صالحة)",
                          systemImage: "exclamationmark.triangle.fill")
                        .font(.footnote)
                        .foregroundStyle(Color.baraWarning)
                }
            }

            Section("درجات المعايير") {
                MiniCriteriaRow(label: "تفاعل المشاركين", value: row.participantEngagement)
                MiniCriteriaRow(label: "استيعاب المنفذين", value: row.executorComprehension)
                MiniCriteriaRow(label: "مطابقة المحتوى", value: row.contentCompliance)
                MiniCriteriaRow(label: "مطابقة التقويم", value: row.evalCompliance)
            }

            RawFieldsSection(headers: data.qualityHeaders, cells: row.raw)
        }
        .scrollContentBackground(.hidden)
        .background { AppBackground() }
        .navigationTitle(row.activityName.isEmpty ? "زيارة جودة" : row.activityName)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                ShareLink(item: RawFieldsSection.plainText(headers: data.qualityHeaders, cells: row.raw)) {
                    Label("مشاركة السجل", systemImage: "square.and.arrow.up")
                }
            }
        }
    }
}

private func semesterLabel(_ id: String) -> String {
    guard !id.isEmpty else { return "خارج الفصول المعرّفة" }
    return (AppConfig.semesters.first { $0.id == id }?.label ?? id).withArabicDigits
}

// MARK: - البيانات الأصلية (كل الأعمدة)
/// يعرض كل خلية من الصف كما وردت من الجدول، باسم عمودها الأصلي وحرفه (A، B، …)
struct RawFieldsSection: View {
    let headers: [String]
    let cells: [String]

    var body: some View {
        Section {
            ForEach(cells.indices, id: \.self) { i in
                let value = cells[i]
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 6) {
                        Text(Self.columnLetter(i))
                            .font(.caption2.monospaced().weight(.bold))
                            .foregroundStyle(.secondary)
                            .padding(.horizontal, 5)
                            .background(Color.primary.opacity(0.07), in: .rect(cornerRadius: 4))
                            .environment(\.layoutDirection, .leftToRight)
                        Text(Self.header(headers, i))
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    Text(value.isEmpty ? "—" : value)
                        .font(.body)
                        .foregroundStyle(value.isEmpty ? .tertiary : .primary)
                        .textSelection(.enabled)
                }
                .padding(.vertical, 2)
                .accessibilityElement(children: .combine)
            }
        } header: {
            Text("البيانات الأصلية من الجدول")
        } footer: {
            Text("\(cells.count.arabicFormatted) عموداً كما وردت من Google Sheets دون أي معالجة. اضغط مطولاً على أي قيمة لنسخها.")
        }
    }

    static func header(_ headers: [String], _ i: Int) -> String {
        let h = i < headers.count ? headers[i].trimmingCharacters(in: .whitespacesAndNewlines) : ""
        return h.isEmpty ? "عمود \((i + 1).arabicFormatted)" : h
    }

    /// حرف العمود كما في جداول البيانات: 0 → A، 25 → Z، 26 → AA
    static func columnLetter(_ index: Int) -> String {
        var n = index + 1
        var result = ""
        while n > 0 {
            let r = (n - 1) % 26
            result = String(UnicodeScalar(65 + r).map(Character.init) ?? "?") + result
            n = (n - 1) / 26
        }
        return result
    }

    /// نص السجل كاملاً للمشاركة/النسخ: "العنوان: القيمة" لكل عمود
    static func plainText(headers: [String], cells: [String]) -> String {
        cells.indices.map { "\(header(headers, $0)): \(cells[$0])" }.joined(separator: "\n")
    }
}

#if DEBUG
#Preview("متصفّح السجلات") {
    NavigationStack { RecordsBrowserView() }
        .previewEnvironment()
}

#Preview("سجل تنفيذ") {
    let data = DataService.preview
    return NavigationStack {
        if let row = data.executionRows.first { ExecutionRecordView(row: row) }
    }
    .previewEnvironment()
}
#endif
