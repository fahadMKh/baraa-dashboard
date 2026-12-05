import SwiftUI

// MARK: - شاشة فتح القفل (بعد غياب طويل)
/// تظهر حين تكون الجلسة محفوظة لكن تجاوز الغياب المدة المحددة (الافتراضي ٣ ساعات).
/// تطلب السمات الحيوية تلقائياً إن كانت مفعّلة، مع بقاء كلمة المرور متاحة دائماً.
struct LockView: View {
    @Environment(AuthService.self) private var auth
    @Environment(\.colorScheme) private var scheme

    @State private var password = ""
    @State private var showError = false
    @State private var failedAttempts = 0
    @FocusState private var passwordFocused: Bool

    var body: some View {
        ZStack {
            AppBackground()

            ScrollView {
                VStack(spacing: 24) {
                    Spacer().frame(height: 48)

                    VStack(spacing: 12) {
                        Image(systemName: "lock.shield.fill")
                            .font(.system(size: 56))
                            .foregroundStyle(Color.baraTealDark)
                            .symbolEffect(.bounce, value: failedAttempts)
                            .accessibilityHidden(true)

                        if let user = auth.currentUser {
                            Text("مرحباً، \(user.name)")
                                .font(.title2.bold())
                                .foregroundStyle(Color.baraTealDark)
                                .multilineTextAlignment(.center)
                        }

                        Text("انتهت مدة الجلسة، أكّد هويتك للمتابعة")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .multilineTextAlignment(.center)
                    }

                    if auth.biometricEnabled {
                        Button {
                            Task { await auth.unlockWithBiometrics() }
                        } label: {
                            Label("الدخول بـ \(auth.biometryName)", systemImage: auth.biometryIcon)
                                .font(.headline)
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.glassProminent)
                        .controlSize(.large)
                        .tint(Color.baraTealDark)

                        Text("أو أدخل كلمة المرور")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }

                    // كلمة المرور — متاحة دائماً كبديل
                    HStack(spacing: 12) {
                        Image(systemName: "lock.fill")
                            .foregroundStyle(.secondary)
                            .frame(width: 24)
                            .accessibilityHidden(true)
                        SecureField("كلمة المرور", text: $password)
                            .textContentType(.password)
                            .submitLabel(.go)
                            .focused($passwordFocused)
                            .onSubmit(attemptUnlock)
                    }
                    .padding(14)
                    .background {
                        RoundedRectangle(cornerRadius: 12, style: .continuous)
                            .fill(scheme == .dark ? Color.white.opacity(0.08) : Color.white.opacity(0.8))
                    }
                    .overlay {
                        RoundedRectangle(cornerRadius: 12, style: .continuous)
                            .stroke(Color.primary.opacity(0.1), lineWidth: 1)
                    }

                    if showError {
                        Label("كلمة المرور غير صحيحة", systemImage: "exclamationmark.triangle.fill")
                            .font(.caption)
                            .foregroundStyle(Color.baraDanger)
                            .transition(.scale.combined(with: .opacity))
                    }

                    Button(action: attemptUnlock) {
                        Label("دخول", systemImage: "arrow.forward.circle.fill")
                            .font(.headline)
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(auth.biometricEnabled ? .glass : .glassProminent)
                    .controlSize(.large)
                    .tint(Color.baraTealDark)
                    .disabled(password.isEmpty)

                    Button("الدخول بحساب آخر") {
                        auth.logout()
                    }
                    .font(.subheadline)
                    .padding(.top, 8)
                }
                .padding(.horizontal, 24)
                .frame(maxWidth: 480)
                .frame(maxWidth: .infinity)
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .sensoryFeedback(.error, trigger: failedAttempts)
        .animation(.smooth, value: showError)
        // طلب السمات الحيوية تلقائياً عند ظهور الشاشة
        .task {
            if auth.biometricEnabled {
                await auth.unlockWithBiometrics()
            }
        }
    }

    private func attemptUnlock() {
        guard !password.isEmpty else { return }
        if auth.unlock(password: password) {
            showError = false
        } else {
            showError = true
            failedAttempts += 1
            password = ""
            passwordFocused = true
        }
    }
}

// MARK: - صفحة اختيار الفصل (إلزامية عند كل فتح للتطبيق)
/// تُعرض بعد كل تشغيل للتطبيق (وبعد تسجيل الدخول بحساب) لتحديد الفصل المعروضة بياناته.
/// الاختيار هنا فصل واحد أو "جميع الفصول"؛ ويبقى تعديله — بما فيه عدة فصول أو نطاق مخصص —
/// متاحاً في أي وقت من ورقة الفلترة.
struct SemesterGateView: View {
    @Environment(DataService.self) private var data
    /// يُستدعى بعد تطبيق الاختيار
    let onContinue: () -> Void

    /// nil = جميع الفصول
    @State private var selection: String?
    @State private var didLoadSelection = false

    /// الأحدث أولاً
    private var semesters: [Semester] {
        AppConfig.semesters.sorted { $0.id > $1.id }
    }

    var body: some View {
        ZStack {
            AppBackground()

            ScrollView {
                VStack(spacing: 20) {
                    VStack(spacing: 10) {
                        Image(systemName: "calendar.badge.clock")
                            .font(.system(size: 52))
                            .foregroundStyle(Color.baraTealDark)
                            .accessibilityHidden(true)
                        Text("اختر الفصل الدراسي")
                            .font(.title2.bold())
                            .foregroundStyle(Color.baraTealDark)
                        Text("ستُعرض بيانات التطبيق حسب الفصل الذي تختاره")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .multilineTextAlignment(.center)
                    }
                    .padding(.top, 32)

                    VStack(spacing: 10) {
                        ForEach(semesters) { sem in
                            semesterRow(sem)
                        }
                        allSemestersRow
                    }
                }
                .padding(.horizontal, 20)
                .padding(.bottom, 24)
                .frame(maxWidth: 560)
                .frame(maxWidth: .infinity)
            }
        }
        // زر المتابعة وملاحظة التعديل مثبّتان أسفل الشاشة
        .safeAreaInset(edge: .bottom, spacing: 0) {
            VStack(spacing: 10) {
                Button(action: apply) {
                    Label("متابعة", systemImage: "arrow.forward.circle.fill")
                        .font(.headline)
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.glassProminent)
                .controlSize(.large)
                .tint(Color.baraTealDark)

                Label("يمكنك تغيير الفصل أو اختيار عدة فصول في أي وقت من زر الفلترة أعلى الشاشة",
                      systemImage: "line.3.horizontal.decrease.circle")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
            }
            .padding(.horizontal, 20)
            .padding(.top, 10)
            .padding(.bottom, 8)
            .frame(maxWidth: 560)
        }
        .sensoryFeedback(.selection, trigger: selection)
        .onAppear(perform: loadSelection)
    }

    // MARK: Rows

    private func semesterRow(_ sem: Semester) -> some View {
        let isCurrent = sem.id == AppConfig.currentSemesterId
        return optionRow(
            title: sem.label.withArabicDigits,
            subtitle: "\(sem.startHijri.displayArabic) – \(sem.endHijri.displayArabic)",
            icon: isCurrent ? "clock.badge.checkmark.fill" : "calendar",
            badge: isCurrent ? "الحالي" : nil,
            isSelected: selection == sem.id
        ) {
            selection = sem.id
        }
    }

    private var allSemestersRow: some View {
        optionRow(
            title: "جميع الفصول",
            subtitle: "عرض كل البيانات دون تقييد بفصل",
            icon: "calendar.badge.checkmark",
            badge: nil,
            isSelected: selection == nil
        ) {
            selection = nil
        }
    }

    private func optionRow(title: String, subtitle: String, icon: String, badge: String?,
                           isSelected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 14) {
                Image(systemName: icon)
                    .font(.title3)
                    .foregroundStyle(isSelected ? Color.pulseTeal : Color.primary.opacity(0.5))
                    .frame(width: 32)
                    .accessibilityHidden(true)

                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 6) {
                        Text(title)
                            .font(.headline)
                            .foregroundStyle(.primary)
                        if let badge {
                            Text(badge)
                                .font(.caption2.bold())
                                .foregroundStyle(Color.pulseTeal)
                                .padding(.horizontal, 7)
                                .padding(.vertical, 2)
                                .background(Color.pulseTeal.opacity(0.14), in: .capsule)
                        }
                    }
                    Text(subtitle)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }

                Spacer(minLength: 0)

                Image(systemName: isSelected ? "checkmark.circle.fill" : "circle")
                    .font(.title3)
                    .foregroundStyle(isSelected ? Color.pulseTeal : Color.primary.opacity(0.25))
                    .contentTransition(.symbolEffect(.replace))
                    .accessibilityHidden(true)
            }
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .surfaceCard(padding: 14, accent: isSelected ? .pulseTeal : nil)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
        .animation(.smooth(duration: 0.2), value: isSelected)
    }

    // MARK: Logic

    /// الاختيار المبدئي: الفصل المحدد حالياً إن كان واحداً، وإلا الفصل الحالي
    private func loadSelection() {
        guard !didLoadSelection else { return }
        didLoadSelection = true
        if data.selectedSemesters.count == 1, let only = data.selectedSemesters.first {
            selection = only
        } else if data.selectedSemesters.isEmpty, data.dateFrom == nil, data.dateTo == nil {
            selection = nil
        } else {
            selection = AppConfig.currentSemesterId
        }
    }

    private func apply() {
        data.selectedSemesters = selection.map { [$0] } ?? []
        data.dateFrom = nil
        data.dateTo = nil
        onContinue()
    }
}

// MARK: - إعدادات الأمان (في الملف الشخصي)
struct SecuritySettingsSection: View {
    @Environment(AuthService.self) private var auth
    @State private var biometricBusy = false

    var body: some View {
        @Bindable var auth = auth

        VStack(alignment: .leading, spacing: 12) {
            SectionHeader(title: "الأمان")

            if auth.canUseBiometrics {
                Toggle(isOn: Binding(
                    get: { auth.biometricEnabled },
                    set: { enable in
                        biometricBusy = true
                        Task {
                            await auth.setBiometricEnabled(enable)
                            biometricBusy = false
                        }
                    }
                )) {
                    Label("الدخول بـ \(auth.biometryName)", systemImage: auth.biometryIcon)
                }
                .disabled(biometricBusy)
                .tint(Color.pulseTeal)

                Divider()
            }

            Picker(selection: $auth.reauthInterval) {
                ForEach(ReauthInterval.allCases) { interval in
                    Text(interval.label).tag(interval)
                }
            } label: {
                Label("طلب تسجيل الدخول", systemImage: "clock.arrow.circlepath")
            }
            .pickerStyle(.menu)
            .tint(Color.pulseTeal)

            Text("يُطلب التحقق من هويتك عند فتح التطبيق بعد غياب يتجاوز هذه المدة.")
                .font(.caption)
                .foregroundStyle(.secondary)
        }
        .surfaceCard(padding: 14)
    }
}

#Preview("اختيار الفصل") {
    SemesterGateView(onContinue: {})
        .environment(DataService())
        .environment(\.layoutDirection, .rightToLeft)
}

#Preview("فتح القفل") {
    LockView()
        .environment(AuthService())
        .environment(\.layoutDirection, .rightToLeft)
}
