import SwiftUI

struct ContentView: View {
    @Environment(DataService.self) private var data
    @Environment(AuthService.self) private var auth
    @State private var showFilterSheet = false
    @State private var showProfileSheet = false

    private var userRole: UserRole {
        auth.currentUser?.role ?? .executor // لن يحدث لأن الدخول إلزامي
    }

    private var allowedTabs: [AppTab] {
        AppTab.allowedTabs(for: userRole)
    }

    private var canExportReport: Bool {
        userRole == .admin || userRole == .leader
    }

    var body: some View {
        TabView {
            if allowedTabs.contains(.overview) {
                Tab("النظرة العامة", systemImage: "chart.bar.fill") {
                    tabPage { OverviewView() }
                }
            }
            if allowedTabs.contains(.stages) {
                Tab("المراحل", systemImage: "building.2.fill") {
                    tabPage { StagesView() }
                }
            }
            if allowedTabs.contains(.teams) {
                Tab("الفرق", systemImage: "person.3.fill") {
                    tabPage { TeamsView() }
                }
            }
            if allowedTabs.contains(.quality) {
                Tab("الجودة", systemImage: "star.fill") {
                    tabPage { QualityView() }
                }
            }
            if allowedTabs.contains(.analytics) {
                Tab("التحليلات", systemImage: "chart.line.uptrend.xyaxis") {
                    tabPage { AnalyticsView() }
                }
            }
            if allowedTabs.contains(.comparison) {
                Tab("المقارنة", systemImage: "arrow.left.arrow.right") {
                    tabPage { SemesterComparisonView() }
                }
            }
            if allowedTabs.contains(.alerts) {
                Tab("التنبيهات", systemImage: "bell.badge.fill") {
                    tabPage { AlertsView() }
                }
            }
            // دور .search: يظهر البحث كزر زجاجي منفصل في نهاية شريط التبويبات (iOS 26)
            if allowedTabs.contains(.search) {
                Tab("البحث", systemImage: "magnifyingglass", role: .search) {
                    tabPage { SearchView() }
                }
            }
        }
        .tabViewStyle(.sidebarAdaptable)
        .tabBarMinimizeBehavior(.onScrollDown)
        .background { SyncBanner() }
        .overlay(alignment: .top) {
            DynamicIslandBanner()
        }
        .sheet(isPresented: $showFilterSheet) {
            FilterSheet()
        }
        .sheet(isPresented: $showProfileSheet) {
            ProfileSheet()
        }
        // يتيح لأمر "خيارات الفلترة" في شريط القوائم (iPad/Mac) فتح الورقة
        .focusedSceneValue(\.showFilterSheet, $showFilterSheet)
        .onChange(of: auth.currentUser, initial: true) { _, newUser in
            applyRoleFilter(newUser)
        }
    }

    private func applyRoleFilter(_ user: AppUser?) {
        guard let user = user else {
            data.roleTeamFilter = nil
            data.roleStageFilter = nil
            return
        }
        switch user.role {
        case .admin:
            data.roleTeamFilter = nil
            data.roleStageFilter = nil
        case .leader:
            data.roleTeamFilter = nil  // قائد الفريق يرى الكل لكن البيانات مفلترة بمرحلته
            data.roleStageFilter = user.stage
        case .executor:
            data.roleTeamFilter = user.team
            data.roleStageFilter = nil
        }
    }

    // MARK: - غلاف مشترك لكل تبويبة
    /// مكوّنات النظام القياسية فقط (NavigationStack + toolbar) لتحصل تلقائياً على مظهر Liquid Glass.
    private func tabPage<V: View>(@ViewBuilder _ content: () -> V) -> some View {
        NavigationStack {
            content()
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background { AppBackground() }
                .navigationTitle(AppConfig.projectName)
                .navigationSubtitle(syncSubtitle)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { toolbarContent }
        }
    }

    // MARK: - Toolbar
    @ToolbarContentBuilder
    private var toolbarContent: some ToolbarContent {
        ToolbarItem(placement: .topBarLeading) {
            Button {
                showProfileSheet = true
            } label: {
                Label("الملف الشخصي", systemImage: auth.currentUser?.role.icon ?? "person.circle")
            }
        }

        ToolbarSpacer(.fixed, placement: .topBarLeading)

        ToolbarItem(placement: .topBarLeading) {
            Button {
                showFilterSheet = true
            } label: {
                Label(filterLabel,
                      systemImage: data.isFiltered ? "line.3.horizontal.decrease.circle.fill" : "calendar")
                    .labelStyle(.titleAndIcon)
            }
            .tint(data.isFiltered ? Color.pulseTeal : nil)
            .accessibilityLabel("خيارات الفلترة")
            .accessibilityValue(filterLabel)
        }

        ToolbarItemGroup(placement: .topBarTrailing) {
            Button {
                Task { await data.refresh() }
            } label: {
                Label(data.isLoading ? "جارٍ التحديث…" : "تحديث البيانات", systemImage: "arrow.clockwise")
                    .symbolEffect(.rotate, options: .repeat(.continuous), isActive: data.isLoading)
            }
            .disabled(data.isLoading)

            if canExportReport {
                // يُولَّد ملف PDF عند المشاركة فقط (وليس عند فتح القائمة)
                ShareLink(
                    item: PDFReport(data: data),
                    preview: SharePreview("تقرير بارع", image: Image(systemName: "doc.richtext"))
                ) {
                    Label("مشاركة التقرير (PDF)", systemImage: "square.and.arrow.up")
                }
            }
        }
    }

    // MARK: - حالة الاتصال (تظهر كعنوان فرعي تحت عنوان الشاشة)
    private var syncSubtitle: Text {
        switch data.syncStatus {
        case .syncing:
            return Text("جارٍ المزامنة…")
        case .failure:
            return Text("غير متصل")
        default:
            guard data.errorMessage == nil else { return Text("غير متصل") }
            if let date = data.lastUpdated {
                return Text("متصل · آخر مزامنة \(date.formatted(.dateTime.hour().minute().locale(AppLocale.arabic)))")
            }
            return Text("متصل")
        }
    }

    private var filterLabel: String {
        if data.dateFrom != nil || data.dateTo != nil {
            return "نطاق مخصص"
        }
        switch data.selectedSemesters.count {
        case 0:  return "كل الفصول"
        case 1:
            // اختصار تسمية الفصل: "الفصل الأول 1447" → "الأول ١٤٤٧"
            if let id = data.selectedSemesters.first,
               let sem = AppConfig.semesters.first(where: { $0.id == id }) {
                let ordinals = ["الأول","الثاني","الثالث","الرابع"]
                let idx = sem.num - 1
                let ord = (idx >= 0 && idx < ordinals.count) ? ordinals[idx] : "\(sem.num)"
                return "\(ord) \(sem.year.arabicDigits)"
            }
            return "فصل"
        default:
            return "\(data.selectedSemesters.count.arabicFormatted) فصول"
        }
    }
}

// MARK: - Focused Values (أوامر شريط القوائم)
extension FocusedValues {
    /// ربط فتح ورقة الفلترة للنافذة النشطة
    @Entry var showFilterSheet: Binding<Bool>?
}

// MARK: - Filter Sheet (multi-semester + date range)
/// نموذج قياسي (Form) داخل NavigationStack — يرث خلفية الورقة الزجاجية وأزرار الشريط القياسية
struct FilterSheet: View {
    @Environment(DataService.self) private var data
    @Environment(\.dismiss) private var dismiss

    @State private var localSemesters: Set<String> = []
    @State private var useDateRange = false
    @State private var localFrom: Date = Calendar.current.date(byAdding: .month, value: -3, to: Date()) ?? Date()
    @State private var localTo: Date = Date()

    var body: some View {
        NavigationStack {
            Form {
                if let currentId = AppConfig.currentSemesterId {
                    Section {
                        Button {
                            localSemesters = [currentId]
                            useDateRange = false
                        } label: {
                            Label("الفصل الحالي", systemImage: "clock.badge.checkmark")
                        }
                    }
                }

                Section("الفصول الدراسية") {
                    selectionRow("جميع الفصول", systemImage: "calendar.badge.checkmark",
                                 isSelected: localSemesters.isEmpty && !useDateRange) {
                        localSemesters = []
                        useDateRange = false
                    }
                    ForEach(AppConfig.semesters) { sem in
                        selectionRow(sem.label, systemImage: "calendar",
                                     isSelected: localSemesters.contains(sem.id)) {
                            if localSemesters.contains(sem.id) {
                                localSemesters.remove(sem.id)
                            } else {
                                localSemesters.insert(sem.id)
                            }
                            useDateRange = false
                        }
                    }
                }

                Section {
                    Toggle("نطاق مخصص (من تاريخ لتاريخ)", isOn: $useDateRange.animation())
                        .onChange(of: useDateRange) { _, on in
                            if on { localSemesters = [] }
                        }
                    if useDateRange {
                        Group {
                            DatePicker("من", selection: $localFrom, displayedComponents: .date)
                            DatePicker("إلى", selection: $localTo, in: localFrom..., displayedComponents: .date)
                        }
                        .environment(\.calendar, Calendar(identifier: .islamicUmmAlQura))
                    }
                }

                Section {
                    Button(role: .destructive) {
                        localSemesters = []
                        useDateRange = false
                        apply()
                        dismiss()
                    } label: {
                        Label("عرض كل البيانات", systemImage: "arrow.counterclockwise")
                    }
                }
            }
            .navigationTitle("خيارات الفلترة")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("إغلاق", role: .close) { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("تطبيق", role: .confirm) { apply(); dismiss() }
                }
            }
        }
        .presentationDetents([.medium, .large])
        .onAppear {
            localSemesters = data.selectedSemesters
            useDateRange   = data.dateFrom != nil || data.dateTo != nil
            if let f = data.dateFrom { localFrom = f }
            if let t = data.dateTo   { localTo   = t }
        }
    }

    private func selectionRow(_ label: String, systemImage: String, isSelected: Bool,
                              action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack {
                Label(label, systemImage: systemImage)
                    .foregroundStyle(.primary)
                Spacer()
                if isSelected {
                    Image(systemName: "checkmark")
                        .fontWeight(.semibold)
                        .foregroundStyle(.tint)
                }
            }
            .contentShape(.rect)
        }
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }

    private func apply() {
        data.selectedSemesters = localSemesters
        if useDateRange {
            data.dateFrom = Calendar.current.startOfDay(for: localFrom)
            data.dateTo   = Calendar.current.startOfDay(for: localTo)
        } else {
            data.dateFrom = nil
            data.dateTo   = nil
        }
    }
}

// MARK: - Profile Sheet (الملف الشخصي — عرض فقط بدون إدارة مستخدمين)
struct ProfileSheet: View {
    @Environment(AuthService.self) private var auth
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 20) {
                    // معلومات المستخدم الحالي
                    if let user = auth.currentUser {
                        // بطاقة المستخدم
                        HStack(spacing: 14) {
                            Image(systemName: user.role.icon)
                                .font(.title)
                                .foregroundStyle(Color.baraTealDark)
                                .frame(width: 52, height: 52)
                                .background(Color.baraAccent.opacity(0.15), in: .circle)
                                .accessibilityHidden(true)

                            VStack(alignment: .leading, spacing: 4) {
                                Text(user.name)
                                    .font(.headline.bold())
                                Text(user.role.label)
                                    .font(.subheadline)
                                    .foregroundStyle(.secondary)
                                if let team = user.team {
                                    Text("فريق \(team)")
                                        .font(.caption)
                                        .foregroundStyle(Color.baraAccent)
                                }
                                if let stage = user.stage {
                                    Text("المرحلة \(stage)")
                                        .font(.caption)
                                        .foregroundStyle(Color.baraPrimary)
                                }
                            }
                            Spacer()
                        }
                        .surfaceCard(padding: 16)
                        .accessibilityElement(children: .combine)

                        // الصلاحيات
                        VStack(alignment: .leading, spacing: 8) {
                            SectionHeader(title: "صلاحياتك")
                            Text(user.role.description)
                                .font(.subheadline)
                                .foregroundStyle(.secondary)

                            let tabs = AppTab.allowedTabs(for: user.role)
                            FlowLayout(spacing: 4) {
                                ForEach(tabs, id: \.self) { tab in
                                    Text(tab.rawValue)
                                        .font(.caption2)
                                        .padding(.horizontal, 8)
                                        .padding(.vertical, 4)
                                        .background(Color.baraAccent.opacity(0.15), in: .capsule)
                                }
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .surfaceCard(padding: 14)

                        // مصدر الدخول
                        Label(auth.isUnifiedMode ? "دخول موحّد مع المنصة" : "دخول محلي",
                              systemImage: auth.isUnifiedMode ? "globe" : "internaldrive")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(10)
                            .background((auth.isUnifiedMode ? Color.green : Color.orange).opacity(0.08),
                                        in: .rect(cornerRadius: 8))

                        // ملاحظة إدارة الحسابات
                        Label("لإدارة الحسابات والصلاحيات، استخدم لوحة التحكم في منصة الويب",
                              systemImage: "info.circle.fill")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(10)
                            .background(Color.baraPrimary.opacity(0.06), in: .rect(cornerRadius: 8))

                        // زر تسجيل الخروج
                        Button(role: .destructive) {
                            auth.logout()
                            dismiss()
                        } label: {
                            Label("تسجيل الخروج", systemImage: "rectangle.portrait.and.arrow.forward")
                                .font(.subheadline.bold())
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.glass)
                        .controlSize(.large)
                    }
                }
                .padding()
            }
            .navigationTitle("الملف الشخصي")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("إغلاق", role: .close) { dismiss() }
                }
            }
        }
        .presentationDetents([.medium, .large])
    }
}

// FlowLayout معرّف في SearchView.swift
