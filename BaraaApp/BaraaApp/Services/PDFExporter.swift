import UIKit
import CoreTransferable
import UniformTypeIdentifiers

// MARK: - PDF Report Generator (تقرير التقييم الأسبوعي لأداء الفرق)
/// يُبنى التقرير من نفس البيانات المعروضة في التطبيق: فلتر الفصول/النطاق الزمني + نطاق صلاحيات المستخدم.
@MainActor
struct PDFExporter {

    // MARK: - Brand Palette
    private nonisolated static let tealDark    = UIColor(red: 0x1C/255, green: 0x5C/255, blue: 0x5C/255, alpha: 1)   // المنفّذ
    private nonisolated static let tealMid     = UIColor(red: 0x3F/255, green: 0x83/255, blue: 0x7A/255, alpha: 1)   // العناوين + الهوية
    private nonisolated static let tealLight   = UIColor(red: 0x9B/255, green: 0xC9/255, blue: 0xC1/255, alpha: 1)   // المطلوب حتى تاريخ التقرير
    private nonisolated static let trackBg     = UIColor(red: 0xE9/255, green: 0xEC/255, blue: 0xEA/255, alpha: 1)   // مستهدف الفصل الكلي
    private nonisolated static let pageBg      = UIColor(red: 0xFA/255, green: 0xF9/255, blue: 0xF5/255, alpha: 1)
    private nonisolated static let zebraBg     = UIColor(red: 0xF5/255, green: 0xF7/255, blue: 0xF5/255, alpha: 1)
    private nonisolated static let borderCol   = UIColor(red: 0xE2/255, green: 0xE2/255, blue: 0xDC/255, alpha: 1)
    private nonisolated static let textPrimary = UIColor(red: 0x2B/255, green: 0x33/255, blue: 0x33/255, alpha: 1)
    private nonisolated static let textMuted   = UIColor(red: 0x6B/255, green: 0x72/255, blue: 0x70/255, alpha: 1)
    private nonisolated static let statusGreen = UIColor(red: 0x3B/255, green: 0x91/255, blue: 0x5A/255, alpha: 1)
    private nonisolated static let statusAmber = UIColor(red: 0xC2/255, green: 0x7A/255, blue: 0x1E/255, alpha: 1)

    // MARK: - Page (A4 Landscape)
    private nonisolated static let pageWidth:  CGFloat = 842
    private nonisolated static let pageHeight: CGFloat = 595
    private nonisolated static let margin:     CGFloat = 28
    private nonisolated static let pageBottom: CGFloat = pageHeight - 36   // أسفل منطقة الجدول (فوق التذييل)

    // MARK: - Column widths (RTL: المرحلة ← الفريق ← التقدم ← البطاقات ← الزيارة ← الإجمالي)
    private nonisolated static let colStageW: CGFloat = 30
    private nonisolated static let colTeamW:  CGFloat = 74
    private nonisolated static let colCardsW: CGFloat = 76
    private nonisolated static let colVisitW: CGFloat = 108
    private nonisolated static let colTotalW: CGFloat = 96
    private nonisolated static let colGap:    CGFloat = 8

    // MARK: - Rows
    private nonisolated static let rowH:      CGFloat = 26
    private nonisolated static let blockPad:  CGFloat = 5
    private nonisolated static let stageGap:  CGFloat = 10

    // MARK: - Public Entry
    static func generateReport(data: DataService) -> Data {
        let report = ReportModel(data: data)
        let pages = paginate(report.stages)
        let pageRect = CGRect(x: 0, y: 0, width: pageWidth, height: pageHeight)
        let renderer = UIGraphicsPDFRenderer(bounds: pageRect)

        return renderer.pdfData { ctx in
            for (pageIndex, segments) in pages.enumerated() {
                ctx.beginPage()
                pageBg.setFill()
                ctx.cgContext.fill(pageRect)

                let isFirst = pageIndex == 0
                drawHeader(report: report, ctx: ctx)
                if isFirst { drawSummary(report: report, ctx: ctx) }

                let headerY = tableTop(firstPage: isFirst)
                drawColumnHeaders(at: headerY, ctx: ctx)

                if report.stages.isEmpty {
                    drawText("لا توجد فرق ضمن نطاق التقرير الحالي",
                             in: CGRect(x: margin, y: headerY + 80, width: pageWidth - 2*margin, height: 30),
                             font: .systemFont(ofSize: 14, weight: .semibold), color: textMuted)
                }

                var cursor = rowsTop(firstPage: isFirst)
                for segment in segments {
                    cursor = drawStageSegment(segment, at: cursor, ctx: ctx) + stageGap
                }

                drawFooter(page: pageIndex + 1, of: pages.count, generatedAt: report.generatedAt, ctx: ctx)
            }
        }
    }

    // MARK: - Report Model
    /// لقطة من بيانات التطبيق وقت التصدير — تحترم الفلاتر الحالية ونطاق الصلاحيات
    private struct ReportModel {
        let reportDate: Date
        let generatedAt: Date
        let scopeLabel: String
        let roleLabel: String?
        let stages: [ReportStage]

        var teams: [ReportTeam] { stages.flatMap(\.teams) }
        var totalExecuted: Int { teams.map(\.executed).reduce(0, +) }
        var totalTarget: Int { teams.map(\.target).reduce(0, +) }
        var completionPct: Double { totalTarget > 0 ? min(100, Double(totalExecuted) / Double(totalTarget) * 100) : 0 }
        var expectedPct: Double {
            totalTarget > 0 ? teams.map { $0.expectedPct * Double($0.target) }.reduce(0, +) / Double(totalTarget) : 0
        }
        var visitedTeams: Int { teams.filter(\.visited).count }

        init(data: DataService) {
            let now = Date()
            generatedAt = now

            let relevantSemesters = data.selectedSemesters.isEmpty
                ? AppConfig.semesters
                : AppConfig.semesters.filter { data.selectedSemesters.contains($0.id) }

            // تاريخ التقرير: نهاية النطاق المفلتر إن كان قبل اليوم، وإلا اليوم
            let filterEnd = data.dateTo ?? relevantSemesters.compactMap { PDFExporter.parseGreg($0.endGreg) }.max()
            reportDate = min(now, filterEnd ?? now)

            scopeLabel = PDFExporter.scopeLabel(for: data)
            if let team = data.roleTeamFilter {
                roleLabel = "فريق \(team)"
            } else if let stage = data.roleStageFilter {
                roleLabel = StageInfo.fullLabel(stage)
            } else {
                roleLabel = nil
            }

            // الفرق التي لديها زيارة جودة منفّذة ضمن نفس الفلاتر
            let visitedTeamNames = Set(
                data.qualityRecords(applyingFilters: true)
                    .filter { $0.visitStatus.trimmingCharacters(in: .whitespaces) == "نعم" || DataService.countsInQualityStats($0) }
                    .map(\.team)
            )

            let date = reportDate
            stages = data.visibleStages.compactMap { stage -> ReportStage? in
                let stats = data.stageStatsFor(stage)
                let teams = stats.teams
                    .filter { data.roleTeamFilter == nil || $0.team == data.roleTeamFilter }
                    .map { t in
                        ReportTeam(name: t.team,
                                   executed: t.totalExecuted,
                                   uniqueCards: t.uniqueCards,
                                   target: t.target,
                                   expectedPct: PDFExporter.expectedPct(stage: stage, semesters: relevantSemesters, at: date),
                                   visited: visitedTeamNames.contains(t.team))
                    }
                guard !teams.isEmpty else { return nil }
                return ReportStage(label: stats.label, teams: teams)
            }
        }
    }

    private struct ReportStage {
        let label: String
        let teams: [ReportTeam]
        var executed: Int { teams.map(\.executed).reduce(0, +) }
        var target: Int { teams.map(\.target).reduce(0, +) }
        var completionPct: Double { target > 0 ? min(100, Double(executed) / Double(target) * 100) : 0 }
        var expectedPct: Double { teams.first?.expectedPct ?? 0 }
    }

    private struct ReportTeam {
        let name: String
        let executed: Int
        let uniqueCards: Int
        let target: Int
        let expectedPct: Double
        let visited: Bool
        var executedPct: Double { target > 0 ? min(100, Double(executed) / Double(target) * 100) : 0 }
    }

    // MARK: - Pagination
    /// جزء من مرحلة يُرسم في صفحة واحدة (تنقسم المرحلة على صفحتين إن لم تتسع)
    private struct Segment {
        let stage: ReportStage
        let rows: Range<Int>
    }

    private static func tableTop(firstPage: Bool) -> CGFloat { firstPage ? 146 : 92 }
    private static func rowsTop(firstPage: Bool) -> CGFloat { tableTop(firstPage: firstPage) + 48 }

    private static func paginate(_ stages: [ReportStage]) -> [[Segment]] {
        var pages: [[Segment]] = [[]]
        var cursor = rowsTop(firstPage: true)
        for stage in stages {
            var start = 0
            while start < stage.teams.count {
                let remaining = stage.teams.count - start
                let fit = Int(floor((pageBottom - cursor - 2*blockPad) / rowH))
                // لا نترك صفاً يتيماً في أسفل الصفحة
                if fit < min(remaining, 2), !(pages[pages.count - 1].isEmpty) {
                    pages.append([])
                    cursor = rowsTop(firstPage: false)
                    continue
                }
                let take = min(max(1, fit), remaining)
                pages[pages.count - 1].append(Segment(stage: stage, rows: start..<(start + take)))
                cursor += CGFloat(take) * rowH + 2*blockPad + stageGap
                start += take
            }
        }
        return pages
    }

    // MARK: - Header
    private static func drawHeader(report: ReportModel, ctx: UIGraphicsPDFRendererContext) {
        // العنوان والتاريخ في المنتصف
        drawText("التقييم الأسبوعي لأداء الفرق",
                 in: CGRect(x: margin, y: 20, width: pageWidth - 2*margin, height: 32),
                 font: .systemFont(ofSize: 24, weight: .heavy), color: tealMid)
        drawText("حتى تاريخ \(hijriLabel(report.reportDate))",
                 in: CGRect(x: margin, y: 52, width: pageWidth - 2*margin, height: 18),
                 font: .systemFont(ofSize: 12, weight: .medium), color: textMuted)

        drawLogoBadge(ctx: ctx)
        drawScopeBadge(report: report, ctx: ctx)

        // فاصل رفيع أسفل الرأس
        let cg = ctx.cgContext
        cg.setStrokeColor(borderCol.cgColor)
        cg.setLineWidth(0.8)
        cg.move(to: CGPoint(x: margin, y: 80))
        cg.addLine(to: CGPoint(x: pageWidth - margin, y: 80))
        cg.strokePath()
    }

    /// شارة الهوية (يمين): بارع | الرياحين
    private static func drawLogoBadge(ctx: UIGraphicsPDFRendererContext) {
        let rect = CGRect(x: pageWidth - margin - 190, y: 20, width: 190, height: 50)
        fillCard(rect, radius: 10, ctx: ctx)

        let half = rect.width / 2
        let right = CGRect(x: rect.minX + half, y: rect.minY, width: half, height: rect.height)
        let left  = CGRect(x: rect.minX, y: rect.minY, width: half, height: rect.height)

        drawText("بارع", in: CGRect(x: right.minX, y: right.minY + 6, width: right.width, height: 24),
                 font: .systemFont(ofSize: 20, weight: .heavy), color: tealMid)
        drawText("برنامج بناء الشخصية المتكاملة", in: CGRect(x: right.minX, y: right.minY + 31, width: right.width, height: 12),
                 font: .systemFont(ofSize: 6.5, weight: .medium), color: textMuted)
        drawText("الرياحين", in: left.insetBy(dx: 4, dy: 0),
                 font: .systemFont(ofSize: 18, weight: .heavy), color: tealMid)

        let cg = ctx.cgContext
        cg.setStrokeColor(borderCol.cgColor)
        cg.setLineWidth(0.6)
        cg.move(to: CGPoint(x: rect.midX, y: rect.minY + 10))
        cg.addLine(to: CGPoint(x: rect.midX, y: rect.maxY - 10))
        cg.strokePath()
    }

    /// شارة نطاق التقرير (يسار): الفلتر المطبّق + نطاق الصلاحية
    private static func drawScopeBadge(report: ReportModel, ctx: UIGraphicsPDFRendererContext) {
        let rect = CGRect(x: margin, y: 20, width: 190, height: 50)
        fillCard(rect, radius: 10, ctx: ctx)
        let inner = rect.insetBy(dx: 12, dy: 0)
        drawText("نطاق التقرير", in: CGRect(x: inner.minX, y: rect.minY + 7, width: inner.width, height: 12),
                 font: .systemFont(ofSize: 8, weight: .semibold), color: textMuted, align: .right)
        let value = [report.scopeLabel, report.roleLabel].compactMap { $0 }.joined(separator: " · ")
        drawText(value, in: CGRect(x: inner.minX, y: rect.minY + 21, width: inner.width, height: 22),
                 font: .systemFont(ofSize: 11.5, weight: .bold), color: tealDark, align: .right)
    }

    // MARK: - Summary (الصفحة الأولى فقط)
    private static func drawSummary(report: ReportModel, ctx: UIGraphicsPDFRendererContext) {
        let tiles: [(String, String, UIColor)] = [
            ("نسبة الإنجاز الكلية", pctText(report.completionPct), tealDark),
            ("المطلوب حتى تاريخ التقرير", pctText(report.expectedPct), tealMid),
            ("التنفيذات", "\(report.totalExecuted.arabicDigits) من \(report.totalTarget.arabicDigits)", tealMid),
            ("زيارات الجودة المنفّذة", "\(report.visitedTeams.arabicDigits) من \(report.teams.count.arabicDigits) فرق", tealMid),
        ]
        let gap: CGFloat = 10
        let y: CGFloat = 90
        let h: CGFloat = 44
        let w = (pageWidth - 2*margin - gap * CGFloat(tiles.count - 1)) / CGFloat(tiles.count)
        // من اليمين لليسار
        for (i, tile) in tiles.enumerated() {
            let x = pageWidth - margin - CGFloat(i + 1) * w - CGFloat(i) * gap
            let rect = CGRect(x: x, y: y, width: w, height: h)
            fillCard(rect, radius: 9, ctx: ctx)
            // شريط لوني رفيع على الحافة اليمنى
            let accent = UIBezierPath(roundedRect: CGRect(x: rect.maxX - 4, y: rect.minY + 9, width: 3, height: h - 18), cornerRadius: 1.5)
            tile.2.setFill(); accent.fill()

            let inner = rect.insetBy(dx: 14, dy: 0)
            drawText(tile.0, in: CGRect(x: inner.minX, y: y + 6, width: inner.width, height: 12),
                     font: .systemFont(ofSize: 8.5, weight: .semibold), color: textMuted, align: .right)
            drawText(tile.1, in: CGRect(x: inner.minX, y: y + 19, width: inner.width, height: 20),
                     font: .systemFont(ofSize: 15, weight: .heavy), color: tile.2, align: .right)
        }
    }

    // MARK: - Column Headers + Legend
    private static func drawColumnHeaders(at y: CGFloat, ctx: UIGraphicsPDFRendererContext) {
        let l = layout
        let h: CGFloat = 24
        func box(_ text: String, x: CGFloat, w: CGFloat) {
            let rect = CGRect(x: x, y: y, width: w, height: h)
            tealMid.setFill()
            UIBezierPath(roundedRect: rect, cornerRadius: 6).fill()
            drawText(text, in: rect, font: .systemFont(ofSize: 10.5, weight: .bold), color: .white)
        }
        box("الإجمالي", x: l.totalX, w: colTotalW)
        box("زيارة الجودة", x: l.visitX, w: colVisitW)
        box("البطاقات", x: l.cardsX, w: colCardsW)
        box("نسبة التقدم مقارنةً بالمطلوب", x: l.progressX, w: l.progressW)
        box("الفريق", x: l.teamX, w: colTeamW)
        box("", x: l.stageX, w: colStageW)

        // الأسطورة: تُرصّ من اليمين لليسار وتتوسّط عمود التقدم
        let items: [(UIColor, String)] = [
            (tealDark,  "المنفّذ حتى تاريخ التقرير"),
            (tealLight, "المطلوب حتى تاريخ التقرير"),
            (trackBg,   "مستهدف الفصل الكلي"),
        ]
        let font = UIFont.systemFont(ofSize: 8, weight: .medium)
        let dot: CGFloat = 8, dotGap: CGFloat = 4, itemGap: CGFloat = 18
        let widths = items.map { textWidth($0.1, font: font) + dot + dotGap }
        let total = widths.reduce(0, +) + itemGap * CGFloat(items.count - 1)
        var x = l.progressX + (l.progressW + total) / 2   // الحافة اليمنى للأسطورة
        let ly = y + h + 6
        for (i, item) in items.enumerated() {
            let dotRect = CGRect(x: x - dot, y: ly + 2, width: dot, height: dot)
            item.0.setFill()
            UIBezierPath(roundedRect: dotRect, cornerRadius: 2).fill()
            let tw = widths[i] - dot - dotGap
            drawText(item.1, in: CGRect(x: x - dot - dotGap - tw, y: ly, width: tw, height: 12),
                     font: font, color: textMuted, align: .right)
            x -= widths[i] + itemGap
        }
    }

    // MARK: - Stage Segment
    private static func drawStageSegment(_ segment: Segment, at y: CGFloat, ctx: UIGraphicsPDFRendererContext) -> CGFloat {
        let l = layout
        let stage = segment.stage
        let blockH = CGFloat(segment.rows.count) * rowH + 2*blockPad

        // بطاقة الصفوف (من عمود الزيارة حتى عمود الفريق)
        let rowsRect = CGRect(x: l.visitX - 4, y: y, width: l.teamX + colTeamW + 4 - (l.visitX - 4), height: blockH)
        fillCard(rowsRect, radius: 10, ctx: ctx)

        for (i, idx) in segment.rows.enumerated() {
            let rowY = y + blockPad + CGFloat(i) * rowH
            if i % 2 == 1 {
                zebraBg.setFill()
                UIBezierPath(roundedRect: CGRect(x: rowsRect.minX + 3, y: rowY, width: rowsRect.width - 6, height: rowH),
                             cornerRadius: 6).fill()
            }
            drawTeamRow(stage.teams[idx], at: rowY, ctx: ctx)
        }

        // وسم المرحلة (عمودي يمين)
        let stageRect = CGRect(x: l.stageX, y: y, width: colStageW, height: blockH)
        tealMid.setFill()
        UIBezierPath(roundedRect: stageRect, cornerRadius: 8).fill()
        let stageName = stage.label.replacingOccurrences(of: "المرحلة ", with: "")
        let fontSize = min(13, max(8, 13 * (blockH - 8) / max(1, textWidth(stageName, font: .systemFont(ofSize: 13, weight: .bold)))))
        drawVerticalText(stageName, in: stageRect, color: .white,
                         font: .systemFont(ofSize: fontSize, weight: .bold), ctx: ctx)

        // إجمالي المرحلة (يسار)
        let totalRect = CGRect(x: l.totalX, y: y, width: colTotalW, height: blockH)
        fillCard(totalRect, radius: 10, ctx: ctx)
        let showSub = blockH >= 44
        drawText(pctText(stage.completionPct),
                 in: CGRect(x: totalRect.minX, y: totalRect.midY - (showSub ? 16 : 11), width: totalRect.width, height: 24),
                 font: .systemFont(ofSize: 19, weight: .heavy),
                 color: stage.completionPct >= stage.expectedPct ? tealDark : statusAmber)
        if showSub {
            drawText("المطلوب \(pctText(stage.expectedPct))",
                     in: CGRect(x: totalRect.minX, y: totalRect.midY + 8, width: totalRect.width, height: 12),
                     font: .systemFont(ofSize: 8, weight: .medium), color: textMuted)
        }

        return y + blockH
    }

    // MARK: - Team Row
    private static func drawTeamRow(_ team: ReportTeam, at y: CGFloat, ctx: UIGraphicsPDFRendererContext) {
        let l = layout
        let rowRect = { (x: CGFloat, w: CGFloat) in CGRect(x: x, y: y, width: w, height: rowH) }

        // اسم الفريق
        drawText(team.name, in: rowRect(l.teamX, colTeamW),
                 font: .systemFont(ofSize: 11.5, weight: .bold), color: tealDark)

        // شريط التقدم
        drawProgressBar(team: team, in: rowRect(l.progressX, l.progressW), ctx: ctx)

        // البطاقات
        drawText("\(team.uniqueCards.arabicDigits) من \(team.target.arabicDigits)", in: rowRect(l.cardsX, colCardsW),
                 font: .systemFont(ofSize: 10.5, weight: .semibold), color: textPrimary)

        // زيارة الجودة — من سجلات الجودة الفعلية
        let color = team.visited ? statusGreen : statusAmber
        let text  = team.visited ? "جرى تنفيذها" : "لم تُنفَّذ بعد"
        let pill = CGRect(x: l.visitX + 6, y: y + 4, width: colVisitW - 12, height: rowH - 8)
        color.withAlphaComponent(0.12).setFill()
        UIBezierPath(roundedRect: pill, cornerRadius: pill.height / 2).fill()

        let font = UIFont.systemFont(ofSize: 9.5, weight: .bold)
        let icon: CGFloat = 9, iconGap: CGFloat = 4
        let contentW = textWidth(text, font: font) + icon + iconGap
        let rightEdge = pill.midX + contentW / 2
        let symbol = team.visited ? "checkmark.circle.fill" : "clock.fill"
        if let img = UIImage(systemName: symbol, withConfiguration: UIImage.SymbolConfiguration(pointSize: icon, weight: .bold))?
            .withTintColor(color, renderingMode: .alwaysOriginal) {
            img.draw(in: CGRect(x: rightEdge - icon, y: pill.midY - icon/2, width: icon, height: icon))
        }
        drawText(text, in: CGRect(x: pill.minX, y: pill.minY, width: rightEdge - icon - iconGap - pill.minX, height: pill.height),
                 font: font, color: color, align: .right)
    }

    // MARK: - Progress Bar (يمتلئ من اليمين لليسار)
    private static func drawProgressBar(team: ReportTeam, in rect: CGRect, ctx: UIGraphicsPDFRendererContext) {
        let barH: CGFloat = 10
        let bar = CGRect(x: rect.minX + 4, y: rect.midY - barH/2, width: rect.width - 8, height: barH)

        func fill(_ pct: Double, _ color: UIColor) -> CGFloat {
            let w = bar.width * CGFloat(max(0, min(100, pct)) / 100)
            guard w > 0 else { return 0 }
            color.setFill()
            UIBezierPath(roundedRect: CGRect(x: bar.maxX - w, y: bar.minY, width: w, height: barH), cornerRadius: barH/2).fill()
            return w
        }
        _ = fill(100, trackBg)
        _ = fill(team.expectedPct, tealLight)
        let execW = fill(team.executedPct, tealDark)

        // نسبة المنفّذ: بجوار نهاية الشريط إن اتسع المكان، وإلا داخله بالأبيض
        let label = pctText(team.executedPct)
        let font = UIFont.systemFont(ofSize: 8.5, weight: .heavy)
        let lw = textWidth(label, font: font) + 4
        let endX = bar.maxX - execW
        if endX - bar.minX >= lw + 4 {
            drawText(label, in: CGRect(x: endX - lw - 3, y: bar.minY - 1, width: lw, height: barH + 2),
                     font: font, color: tealDark, align: .right)
        } else {
            drawText(label, in: CGRect(x: endX + 4, y: bar.minY - 1, width: lw, height: barH + 2),
                     font: font, color: .white, align: .left)
        }
    }

    // MARK: - Footer
    private static func drawFooter(page: Int, of pageCount: Int, generatedAt: Date, ctx: UIGraphicsPDFRendererContext) {
        let y = pageHeight - 26
        let cg = ctx.cgContext
        cg.setStrokeColor(borderCol.cgColor)
        cg.setLineWidth(0.6)
        cg.move(to: CGPoint(x: margin, y: y - 6))
        cg.addLine(to: CGPoint(x: pageWidth - margin, y: y - 6))
        cg.strokePath()

        let font = UIFont.systemFont(ofSize: 8.5, weight: .medium)
        let width = pageWidth - 2*margin
        drawText("س/ لماذا المطلوب مني أكثر من غيري؟  ج/ لأن درجتك محسوبة باعتبار استحقاق الزيارة",
                 in: CGRect(x: margin, y: y, width: width, height: 14), font: font, color: textMuted)
        drawText("أُنشئ من تطبيق بارع · \(hijriLabel(generatedAt))",
                 in: CGRect(x: margin, y: y, width: width, height: 14), font: font, color: textMuted, align: .right)
        drawText("صفحة \(page.arabicDigits) من \(pageCount.arabicDigits)",
                 in: CGRect(x: margin, y: y, width: width, height: 14), font: font, color: textMuted, align: .left)
    }

    // MARK: - Layout
    private struct Layout {
        let totalX, visitX, cardsX, progressX, progressW, teamX, stageX: CGFloat
    }
    private static var layout: Layout {
        let totalX    = margin
        let visitX    = totalX + colTotalW + colGap
        let cardsX    = visitX + colVisitW + colGap
        let progressX = cardsX + colCardsW + colGap
        let stageX    = pageWidth - margin - colStageW
        let teamX     = stageX - colGap - colTeamW
        return Layout(totalX: totalX, visitX: visitX, cardsX: cardsX,
                      progressX: progressX, progressW: teamX - colGap - progressX,
                      teamX: teamX, stageX: stageX)
    }

    // MARK: - Drawing helpers
    /// بطاقة بيضاء بحد رفيع وظل خفيف
    private static func fillCard(_ rect: CGRect, radius: CGFloat, ctx: UIGraphicsPDFRendererContext) {
        let cg = ctx.cgContext
        let path = UIBezierPath(roundedRect: rect, cornerRadius: radius)
        cg.saveGState()
        cg.setShadow(offset: CGSize(width: 0, height: 1), blur: 3, color: UIColor.black.withAlphaComponent(0.06).cgColor)
        UIColor.white.setFill()
        path.fill()
        cg.restoreGState()
        borderCol.setStroke()
        path.lineWidth = 0.6
        path.stroke()
    }

    /// نص متوسّط عمودياً داخل المستطيل
    private static func drawText(_ text: String, in rect: CGRect, font: UIFont, color: UIColor, align: NSTextAlignment = .center) {
        let attrs: [NSAttributedString.Key: Any] = [
            .font: font,
            .foregroundColor: color,
            .paragraphStyle: rtlParagraph(alignment: align)
        ]
        let h = ceil(font.lineHeight)
        let r = CGRect(x: rect.minX, y: rect.midY - h/2, width: rect.width, height: h + 1)
        (text as NSString).draw(with: r, options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine], attributes: attrs, context: nil)
    }

    private static func textWidth(_ text: String, font: UIFont) -> CGFloat {
        ceil((text as NSString).size(withAttributes: [.font: font]).width)
    }

    private static func drawVerticalText(_ text: String, in rect: CGRect, color: UIColor, font: UIFont, ctx: UIGraphicsPDFRendererContext) {
        let cg = ctx.cgContext
        cg.saveGState()
        cg.translateBy(x: rect.midX, y: rect.midY)
        cg.rotate(by: -.pi / 2)
        let w = textWidth(text, font: font) + 2
        drawText(text, in: CGRect(x: -w/2, y: -font.lineHeight/2, width: w, height: font.lineHeight),
                 font: font, color: color)
        cg.restoreGState()
    }

    private static func rtlParagraph(alignment: NSTextAlignment) -> NSMutableParagraphStyle {
        let style = NSMutableParagraphStyle()
        style.baseWritingDirection = .rightToLeft
        style.alignment = alignment
        style.lineBreakMode = .byTruncatingTail
        return style
    }

    // MARK: - Dates & scope
    private nonisolated static let gregParser: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = TimeZone(identifier: "Asia/Riyadh")
        f.dateFormat = "yyyy/MM/dd"
        return f
    }()

    private nonisolated static func parseGreg(_ s: String) -> Date? { gregParser.date(from: s) }

    /// النسبة المطلوبة حتى التاريخ = Σ(مستهدف الفصل × نسبة ما مضى منه) ÷ Σ(مستهدف الفصل)
    private static func expectedPct(stage: String, semesters: [Semester], at date: Date) -> Double {
        var expected = 0.0, total = 0.0
        for sem in semesters {
            let target = Double(AppConfig.target(stage: stage, semesterId: sem.id))
            total += target
            guard let s = parseGreg(sem.startGreg), let e = parseGreg(sem.endGreg), e > s else { continue }
            let ratio = max(0, min(1, date.timeIntervalSince(s) / e.timeIntervalSince(s)))
            expected += target * ratio
        }
        return total > 0 ? expected / total * 100 : 0
    }

    private static func scopeLabel(for data: DataService) -> String {
        if data.dateFrom != nil || data.dateTo != nil {
            let from = data.dateFrom.map { "من \(hijriLabel($0))" }
            let to   = data.dateTo.map { "إلى \(hijriLabel($0))" }
            return [from, to].compactMap { $0 }.joined(separator: " ")
        }
        let sems = AppConfig.semesters.filter { data.selectedSemesters.contains($0.id) }
        if sems.isEmpty { return "جميع الفصول" }
        return sems.map(\.label.withArabicDigits).joined(separator: "، ")
    }

    private static func hijriLabel(_ date: Date) -> String {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "Asia/Riyadh") ?? .current
        let c = cal.dateComponents([.year, .month, .day], from: date)
        let h = DateUtils.gregorianToHijri(year: c.year ?? 2025, month: c.month ?? 1, day: c.day ?? 1)
        return "\(h.displayArabic)هـ"
    }

    // MARK: - Numbers
    /// ٤٥٪ أو ٤٥٫٥٪ — بدون فاصلة عشرية إن كان العدد صحيحاً
    private static func pctText(_ v: Double) -> String {
        let value = v.isFinite ? (v * 10).rounded() / 10 : 0
        let fmt = NumberFormatter()
        fmt.locale = Locale(identifier: "ar_SA")
        fmt.numberStyle = .decimal
        fmt.minimumFractionDigits = 0
        fmt.maximumFractionDigits = value.truncatingRemainder(dividingBy: 1) == 0 ? 0 : 1
        fmt.usesGroupingSeparator = false
        return (fmt.string(from: NSNumber(value: value)) ?? "\(value)") + "٪"
    }
}

// MARK: - PDF Report (Transferable)
/// تقرير قابل للمشاركة عبر ShareLink — يُولَّد ملف PDF عند المشاركة فعلياً فقط.
/// يحل محل UIActivityViewController (ShareSheet) ويعمل على iPhone وiPad وMac.
struct PDFReport: Transferable {
    /// DataService معزولة على MainActor، لذا فهي Sendable ويمكن حملها هنا بأمان
    let data: DataService

    static var transferRepresentation: some TransferRepresentation {
        DataRepresentation(exportedContentType: .pdf) { report in
            await PDFExporter.generateReport(data: report.data)
        }
        .suggestedFileName("تقرير بارع.pdf")
    }
}
