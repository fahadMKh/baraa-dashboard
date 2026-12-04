//
//  BaraaAppTests.swift
//  BaraaAppTests
//
//  اختبارات المنطق الذي أُصلح في مراجعة الجودة: تحليل CSV، التحويل الهجري،
//  الأرقام العربية، تحليل التواريخ، نطاق الصلاحيات، ثبات المعرّفات.
//

import Foundation
import Testing
@testable import BaraaApp

// MARK: - CSV
@Suite("تحليل CSV")
struct CSVParsingTests {

    @Test("الحقول المقتبسة تحتفظ بالفواصل وعلامات التنصيص المزدوجة")
    func quotedFields() {
        let csv = "a,b,c\n\"اسم، مع فاصلة\",\"قال \"\"مرحبا\"\"\",3"
        let rows = DataService.parseCSV(csv)
        #expect(rows.count == 2)
        #expect(rows[1] == ["اسم، مع فاصلة", "قال \"مرحبا\"", "3"])
    }

    @Test("CRLF والأسطر الفارغة")
    func lineEndingsAndBlankLines() {
        let csv = "h1,h2\r\n1,2\r\n\r\n,\r\n3,4"
        let rows = DataService.parseCSV(csv)
        #expect(rows == [["h1", "h2"], ["1", "2"], ["3", "4"]])
    }

    @Test("الفاصلة داخل اسم المستخدم لا تكسر الصف (إصلاح AuthService)")
    func usersRowWithComma() {
        let csv = "username,name,password,role,team\nali,\"علي، القائد\",MTIz,قائد فريق,سمو"
        let rows = DataService.parseCSV(csv)
        #expect(rows[1].count == 5)
        #expect(rows[1][1] == "علي، القائد")
        #expect(rows[1][4] == "سمو")
    }

    @Test("صف التنفيذ: التاريخ يُحلَّل مرة واحدة والمستفيدون بأرقام عربية")
    func executionRowParsing() {
        let header = (0..<12).map { "c\($0)" }.joined(separator: ",")
        let row = "2025/08/03 10:00:00,نعم,المتوسطة,أثر,التعاون,ورشة,محمد,٤٥,,الرياض,مدرسة,٢٥ طالب"
        let rows = DataService.parseExecution(csv: header + "\n" + row)
        #expect(rows.count == 1)
        let r = try! #require(rows.first)
        #expect(r.executed)
        #expect(r.beneficiaries == 25)
        #expect(r.date != nil)
    }

    @Test("صف بتاريخ غير صالح يعطي date = nil بدل .distantPast")
    func invalidDateBecomesNil() {
        let header = (0..<6).map { "c\($0)" }.joined(separator: ",")
        let rows = DataService.parseExecution(csv: header + "\nبلا تاريخ,نعم,المتوسطة,أثر,بطاقة,ورشة")
        #expect(rows.first?.date == nil)
    }
}

// MARK: - Dates
@Suite("التواريخ")
struct DateTests {

    @Test("التحويل الهجري يطابق حدود الفصول المعتمدة",
          arguments: [
            (2024, 8, 18, HijriDate(year: 1446, month: 2, day: 14)),
            (2025, 6, 26, HijriDate(year: 1447, month: 1, day: 1)),
          ])
    func gregorianToHijri(y: Int, m: Int, d: Int, expected: HijriDate) {
        #expect(DateUtils.gregorianToHijri(year: y, month: m, day: d) == expected)
    }

    @Test("parseDate يقبل الصيغ المعتمدة", arguments: [
        "2025/08/03 10:00:00", "2025/08/03", "2025-08-03", "03/08/2025",
    ])
    func parseDateFormats(input: String) {
        let date = DataService.parseDate(input)
        #expect(date != .distantPast)
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "Asia/Riyadh")!
        #expect(cal.component(.year, from: date) == 2025)
    }

    @Test("parseDate يعيد distantPast للنص غير الصالح")
    func parseDateInvalid() {
        #expect(DataService.parseDate("") == .distantPast)
        #expect(DataService.parseDate("غير معروف") == .distantPast)
    }

    @Test("تحليل التاريخ الهجري النصي")
    func hijriTextual() {
        #expect(DateUtils.parseHijriDate("١٥ رمضان ١٤٤٦") == HijriDate(year: 1446, month: 9, day: 15))
        #expect(DateUtils.parseHijriDate("1446/05/16") == HijriDate(year: 1446, month: 5, day: 16))
    }
}

// MARK: - Digits
@Suite("الأرقام العربية")
struct DigitTests {

    @Test func arabicIndicToASCII() {
        #expect(DateUtils.arabicIndicToASCII("١٤٤٦/٠٥/١٦") == "1446/05/16")
        #expect(DateUtils.arabicIndicToASCII("۱۲۳") == "123") // أرقام فارسية
    }

    @Test func intArabicDigits() {
        #expect(1447.arabicDigits == "١٤٤٧")
    }

    @Test("withArabicDigits يحوّل الأرقام اللاتينية فقط ويُبقي النص")
    func stringWithArabicDigits() {
        #expect("الفصل الأول 1446".withArabicDigits == "الفصل الأول ١٤٤٦")
        #expect("بدون أرقام".withArabicDigits == "بدون أرقام")
    }
}

// MARK: - Stable identity
@Suite("ثبات المعرّفات")
struct IdentityTests {

    @Test("TeamStats معرّفه مشتق من البيانات — لا يتغيّر بإعادة الحساب")
    func teamStatsStableID() {
        func make() -> TeamStats {
            TeamStats(team: "أثر", stage: "المتوسطة", totalExecuted: 1, uniqueCards: 1, cards: [],
                      target: 10, completionRate: 10, avgQuality: 0, qualityCount: 0, beneficiaries: 0)
        }
        #expect(make().id == make().id)
    }
}

// MARK: - Role scope & alerts (MainActor)
@MainActor
@Suite("الصلاحيات والتنبيهات")
struct RoleScopeTests {

    private func row(team: String, stage: String) -> ExecutionRow {
        ExecutionRow(timestamp: "2025/08/03", executed: true, stage: stage, team: team, card: "بطاقة",
                     method: "", executor: "", duration: "", hijriDate: "", region: "", placeType: "",
                     beneficiaries: 0, executorRating: "", contentRating: "", interactionRating: "",
                     notes: "", evalMethod: "", semesterId: "1447-1")
    }

    @Test("المنفذ يرى صفوف فريقه فقط")
    func executorScope() {
        let data = DataService()
        data.executionRows = [row(team: "أثر", stage: "المتوسطة"), row(team: "سمو", stage: "الثانوية")]
        data.roleTeamFilter = "أثر"
        #expect(data.roleScopedExecRows.map(\.team) == ["أثر"])
    }

    @Test("قائد الفريق يرى مرحلته فقط")
    func leaderScope() {
        let data = DataService()
        data.executionRows = [row(team: "أثر", stage: "المتوسطة"), row(team: "سمو", stage: "الثانوية")]
        data.roleStageFilter = "الثانوية"
        #expect(data.roleScopedExecRows.map(\.stage) == ["الثانوية"])
        #expect(data.visibleStages == ["الثانوية"])
    }

    @Test("المشرف يرى الكل")
    func adminScope() {
        let data = DataService()
        data.executionRows = [row(team: "أثر", stage: "المتوسطة"), row(team: "سمو", stage: "الثانوية")]
        #expect(data.roleScopedExecRows.count == 2)
    }

    @Test("مساواة التنبيهات بالمحتوى لا بالمعرّف العشوائي")
    func alertEquality() {
        func make() -> SmartAlerts.Alert {
            .init(type: .noActivity, team: "أثر", stage: "المتوسطة", message: "رسالة",
                  icon: "moon.zzz.fill", color: "9E9E9E", timestamp: .now)
        }
        #expect(make() == make())
    }
}
