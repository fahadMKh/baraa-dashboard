import SwiftUI

// MARK: - Baraa AI Logo
/// شعار "ذكاء بارع" مقسوماً إلى أجزائه الأربعة كأشكال SwiftUI مستقلة — ليُحرَّك كل جزء وحده.
/// المسارات مولَّدة آلياً من ملف SVG الأصلي (لوحة 512×512)؛ عند تغيير الشعار يُعاد توليدها لا تحريرها يدوياً.
enum BaraaAILogoPart: CaseIterable {
    /// الجسم الرئيسي (اليسار)
    case body
    /// الخط الأيمن المائل مع انحنائه السفلي
    case stroke
    /// النقطة السفلية
    case dot
    /// الشريط العرضي
    case band

    fileprivate var path: Path {
        switch self {
        case .body:   BaraaAILogoPaths.body
        case .stroke: BaraaAILogoPaths.stroke
        case .dot:    BaraaAILogoPaths.dot
        case .band:   BaraaAILogoPaths.band
        }
    }
}

/// جزء واحد من الشعار، مُحجَّم ومتمركز داخل الإطار مع الحفاظ على النسبة.
/// كل الأجزاء تستخدم نفس التحويل (حدود الشعار كاملاً) فتبقى متطابقة عند تركيبها فوق بعض.
struct BaraaAILogoShape: Shape {
    let part: BaraaAILogoPart

    func path(in rect: CGRect) -> Path {
        let box = BaraaAILogoPaths.bounds
        let scale = min(rect.width / box.width, rect.height / box.height)
        let transform = CGAffineTransform(translationX: -box.midX, y: -box.midY)
            .concatenating(CGAffineTransform(scaleX: scale, y: scale))
            .concatenating(CGAffineTransform(translationX: rect.midX, y: rect.midY))
        return part.path.applying(transform)
    }
}

/// الشعار كاملاً كشكل واحد (للاستخدام الثابت)
struct BaraaAILogo: View {
    var body: some View {
        ZStack {
            ForEach(BaraaAILogoPart.allCases, id: \.self) { part in
                BaraaAILogoShape(part: part).fill(style: FillStyle(eoFill: true))
            }
        }
    }
}

// MARK: - Paths (generated)

private enum BaraaAILogoPaths {
    /// حدود الشعار كاملاً — للتمركز
    static let bounds: CGRect = [body, stroke, dot, band]
        .map(\.boundingRect)
        .reduce(CGRect.null) { $0.union($1) }

    /// stroke
    static let stroke: Path = {
        var p = Path()
        p.move(to: .init(x: 304.5, y: 450.9))
        p.addCurve(to: .init(x: 281.3, y: 450), control1: .init(x: 294.6, y: 450.8), control2: .init(x: 284.2, y: 450.4))
        p.addCurve(to: .init(x: 271.6, y: 447), control1: .init(x: 278.4, y: 449.6), control2: .init(x: 274.1, y: 448.2))
        p.addCurve(to: .init(x: 263.4, y: 440.7), control1: .init(x: 269.1, y: 445.8), control2: .init(x: 265.4, y: 443))
        p.addCurve(to: .init(x: 257.6, y: 432.1), control1: .init(x: 261.4, y: 438.4), control2: .init(x: 258.8, y: 434.5))
        p.addCurve(to: .init(x: 255.6, y: 416.6), control1: .init(x: 255.8, y: 428.4), control2: .init(x: 255.5, y: 426.1))
        p.addCurve(to: .init(x: 261.8, y: 380.5), control1: .init(x: 255.6, y: 406.5), control2: .init(x: 256.2, y: 403.3))
        p.addCurve(to: .init(x: 272.5, y: 334), control1: .init(x: 265.2, y: 366.8), control2: .init(x: 270, y: 345.8))
        p.addCurve(to: .init(x: 287.5, y: 260.7), control1: .init(x: 275.1, y: 322.2), control2: .init(x: 281.8, y: 289.2))
        p.addCurve(to: .init(x: 308, y: 159.2), control1: .init(x: 293.3, y: 232.3), control2: .init(x: 302.5, y: 186.6))
        p.addCurve(to: .init(x: 322.6, y: 90), control1: .init(x: 313.6, y: 131.9), control2: .init(x: 320.1, y: 100.7))
        p.addCurve(to: .init(x: 331.6, y: 54.5), control1: .init(x: 325.1, y: 79.3), control2: .init(x: 329.1, y: 63.3))
        p.addCurve(to: .init(x: 337.9, y: 36), control1: .init(x: 334.1, y: 45.7), control2: .init(x: 336.9, y: 37.4))
        p.addCurve(to: .init(x: 342.4, y: 33.2), control1: .init(x: 338.9, y: 34.6), control2: .init(x: 340.9, y: 33.4))
        p.addCurve(to: .init(x: 351.8, y: 36.5), control1: .init(x: 344.1, y: 33), control2: .init(x: 347.6, y: 34.2))
        p.addCurve(to: .init(x: 364.4, y: 44.4), control1: .init(x: 355.5, y: 38.6), control2: .init(x: 361.1, y: 42.1))
        p.addCurve(to: .init(x: 372.8, y: 51.8), control1: .init(x: 367.6, y: 46.6), control2: .init(x: 371.4, y: 49.9))
        p.addCurve(to: .init(x: 374.7, y: 63.8), control1: .init(x: 375.1, y: 54.9), control2: .init(x: 375.2, y: 55.6))
        p.addCurve(to: .init(x: 363.1, y: 128), control1: .init(x: 374.4, y: 68.8), control2: .init(x: 369.5, y: 96.2))
        p.addCurve(to: .init(x: 339.5, y: 248), control1: .init(x: 357, y: 158.5), control2: .init(x: 346.4, y: 212.5))
        p.addCurve(to: .init(x: 323.4, y: 329), control1: .init(x: 332.6, y: 283.5), control2: .init(x: 325.3, y: 319.9))
        p.addCurve(to: .init(x: 315.4, y: 359.7), control1: .init(x: 321.4, y: 338.1), control2: .init(x: 317.8, y: 351.9))
        p.addCurve(to: .init(x: 304.4, y: 394.7), control1: .init(x: 312.9, y: 367.6), control2: .init(x: 308, y: 383.3))
        p.addCurve(to: .init(x: 297, y: 421.4), control1: .init(x: 300.9, y: 406.2), control2: .init(x: 297.5, y: 418.1))
        p.addCurve(to: .init(x: 297.5, y: 431.4), control1: .init(x: 296.3, y: 425.8), control2: .init(x: 296.4, y: 428.2))
        p.addCurve(to: .init(x: 301.5, y: 437.8), control1: .init(x: 298.3, y: 433.6), control2: .init(x: 300.1, y: 436.5))
        p.addCurve(to: .init(x: 309.7, y: 440), control1: .init(x: 303.5, y: 439.5), control2: .init(x: 305.3, y: 440))
        p.addCurve(to: .init(x: 318.5, y: 438.4), control1: .init(x: 312.7, y: 440), control2: .init(x: 316.7, y: 439.3))
        p.addCurve(to: .init(x: 326.4, y: 432), control1: .init(x: 320.4, y: 437.5), control2: .init(x: 323.9, y: 434.7))
        p.addCurve(to: .init(x: 333.4, y: 418.9), control1: .init(x: 330, y: 428.2), control2: .init(x: 331.4, y: 425.6))
        p.addCurve(to: .init(x: 339.9, y: 395.5), control1: .init(x: 334.8, y: 414.3), control2: .init(x: 337.7, y: 403.8))
        p.addCurve(to: .init(x: 346.9, y: 368.5), control1: .init(x: 342.1, y: 387.3), control2: .init(x: 345.2, y: 375.1))
        p.addCurve(to: .init(x: 352.6, y: 348.5), control1: .init(x: 348.6, y: 361.9), control2: .init(x: 351.2, y: 352.9))
        p.addCurve(to: .init(x: 357.8, y: 336.5), control1: .init(x: 354, y: 344.1), control2: .init(x: 356.3, y: 338.7))
        p.addCurve(to: .init(x: 364.3, y: 330.5), control1: .init(x: 359.3, y: 334.3), control2: .init(x: 362.2, y: 331.6))
        p.addCurve(to: .init(x: 383.5, y: 328.6), control1: .init(x: 367.6, y: 328.7), control2: .init(x: 369.8, y: 328.5))
        p.addCurve(to: .init(x: 400.2, y: 329.8), control1: .init(x: 393.5, y: 328.6), control2: .init(x: 399.4, y: 329))
        p.addCurve(to: .init(x: 398.1, y: 344.9), control1: .init(x: 401, y: 330.6), control2: .init(x: 400.4, y: 334.6))
        p.addCurve(to: .init(x: 390.4, y: 375.7), control1: .init(x: 396.4, y: 352.6), control2: .init(x: 392.9, y: 366.4))
        p.addCurve(to: .init(x: 382.9, y: 402), control1: .init(x: 387.9, y: 384.9), control2: .init(x: 384.5, y: 396.8))
        p.addCurve(to: .init(x: 376.9, y: 417.1), control1: .init(x: 381.2, y: 407.2), control2: .init(x: 378.5, y: 414))
        p.addCurve(to: .init(x: 369.2, y: 428.3), control1: .init(x: 375.2, y: 420.1), control2: .init(x: 371.8, y: 425.2))
        p.addCurve(to: .init(x: 358.6, y: 438.5), control1: .init(x: 366.6, y: 431.4), control2: .init(x: 361.9, y: 436))
        p.addCurve(to: .init(x: 346.6, y: 446), control1: .init(x: 355.4, y: 440.9), control2: .init(x: 350, y: 444.3))
        p.addCurve(to: .init(x: 331.5, y: 450), control1: .init(x: 342.2, y: 448.1), control2: .init(x: 338, y: 449.3))
        p.addCurve(to: .init(x: 304.5, y: 450.9), control1: .init(x: 326.5, y: 450.5), control2: .init(x: 314.4, y: 450.9))
        p.closeSubpath()
        return p
    }()

    /// dot
    static let dot: Path = {
        var p = Path()
        p.move(to: .init(x: 248.5, y: 484.4))
        p.addCurve(to: .init(x: 242.5, y: 484.1), control1: .init(x: 246.3, y: 484.7), control2: .init(x: 243.6, y: 484.6))
        p.addCurve(to: .init(x: 238.3, y: 480.9), control1: .init(x: 241.4, y: 483.6), control2: .init(x: 239.5, y: 482.2))
        p.addCurve(to: .init(x: 235, y: 475.5), control1: .init(x: 237.1, y: 479.6), control2: .init(x: 235.6, y: 477.2))
        p.addCurve(to: .init(x: 235.1, y: 467.8), control1: .init(x: 234.2, y: 473.4), control2: .init(x: 234.2, y: 471.4))
        p.addCurve(to: .init(x: 239.3, y: 459.8), control1: .init(x: 235.8, y: 464.8), control2: .init(x: 237.4, y: 461.8))
        p.addCurve(to: .init(x: 245.7, y: 455.4), control1: .init(x: 241, y: 458.1), control2: .init(x: 243.9, y: 456.1))
        p.addCurve(to: .init(x: 254.2, y: 454), control1: .init(x: 247.5, y: 454.6), control2: .init(x: 251.3, y: 454))
        p.addCurve(to: .init(x: 261.7, y: 455.5), control1: .init(x: 257.4, y: 454), control2: .init(x: 260.4, y: 454.6))
        p.addCurve(to: .init(x: 265, y: 460.5), control1: .init(x: 262.9, y: 456.3), control2: .init(x: 264.4, y: 458.6))
        p.addCurve(to: .init(x: 265.5, y: 468), control1: .init(x: 265.7, y: 462.5), control2: .init(x: 265.9, y: 465.7))
        p.addCurve(to: .init(x: 262, y: 475.8), control1: .init(x: 265.1, y: 470.2), control2: .init(x: 263.6, y: 473.7))
        p.addCurve(to: .init(x: 255.8, y: 481.8), control1: .init(x: 260.5, y: 478), control2: .init(x: 257.7, y: 480.7))
        p.addCurve(to: .init(x: 248.5, y: 484.4), control1: .init(x: 253.9, y: 483), control2: .init(x: 250.6, y: 484.1))
        p.closeSubpath()
        return p
    }()

    /// body
    static let body: Path = {
        var p = Path()
        p.move(to: .init(x: 286.5, y: 268.5))
        p.addCurve(to: .init(x: 270.4, y: 265), control1: .init(x: 279, y: 262.9), control2: .init(x: 276.7, y: 262.8))
        p.addCurve(to: .init(x: 257.3, y: 262.9), control1: .init(x: 263.1, y: 267.6), control2: .init(x: 262.3, y: 267.4))
        p.addCurve(to: .init(x: 248.4, y: 245.6), control1: .init(x: 252.2, y: 258.2), control2: .init(x: 251.9, y: 257.5))
        p.addCurve(to: .init(x: 239.6, y: 207.4), control1: .init(x: 246.3, y: 238.8), control2: .init(x: 242.4, y: 221.6))
        p.addCurve(to: .init(x: 229.6, y: 155.7), control1: .init(x: 236.8, y: 193.2), control2: .init(x: 232.3, y: 170))
        p.addCurve(to: .init(x: 220.4, y: 115.8), control1: .init(x: 226.9, y: 141.5), control2: .init(x: 222.8, y: 123.5))
        p.addCurve(to: .init(x: 211.6, y: 94.9), control1: .init(x: 217, y: 104.6), control2: .init(x: 215.2, y: 100.3))
        p.addCurve(to: .init(x: 201, y: 84), control1: .init(x: 209.1, y: 91.2), control2: .init(x: 204.4, y: 86.3))
        p.addCurve(to: .init(x: 190, y: 80.2), control1: .init(x: 197.7, y: 81.7), control2: .init(x: 192.7, y: 80))
        p.addCurve(to: .init(x: 182.4, y: 86.5), control1: .init(x: 186, y: 80.5), control2: .init(x: 184.5, y: 81.7))
        p.addCurve(to: .init(x: 179.8, y: 100.8), control1: .init(x: 180.9, y: 89.8), control2: .init(x: 179.7, y: 96.2))
        p.addCurve(to: .init(x: 184.3, y: 133.6), control1: .init(x: 179.8, y: 105.4), control2: .init(x: 181.8, y: 120.2))
        p.addCurve(to: .init(x: 197.7, y: 201.3), control1: .init(x: 186.8, y: 147), control2: .init(x: 192.8, y: 177.5))
        p.addCurve(to: .init(x: 214.2, y: 281.6), control1: .init(x: 202.5, y: 225.1), control2: .init(x: 209.9, y: 261.2))
        p.addCurve(to: .init(x: 225.7, y: 329.8), control1: .init(x: 218.6, y: 302.9), control2: .init(x: 223.5, y: 323.4))
        p.addCurve(to: .init(x: 234, y: 345.4), control1: .init(x: 228.9, y: 339.1), control2: .init(x: 230.3, y: 341.7))
        p.addCurve(to: .init(x: 242.8, y: 351.3), control1: .init(x: 236.5, y: 347.8), control2: .init(x: 240.4, y: 350.4))
        p.addCurve(to: .init(x: 279.2, y: 341.4), control1: .init(x: 246.1, y: 352.4), control2: .init(x: 254.4, y: 350.2))
        p.addCurve(to: .init(x: 313.3, y: 331.3), control1: .init(x: 296.8, y: 335.2), control2: .init(x: 312.2, y: 330.7))
        p.addCurve(to: .init(x: 316.5, y: 337.8), control1: .init(x: 314.7, y: 332.1), control2: .init(x: 315.8, y: 334.4))
        p.addCurve(to: .init(x: 317, y: 346.8), control1: .init(x: 317.1, y: 340.6), control2: .init(x: 317.3, y: 344.7))
        p.addCurve(to: .init(x: 315.2, y: 354.1), control1: .init(x: 316.7, y: 348.9), control2: .init(x: 315.9, y: 352.2))
        p.addCurve(to: .init(x: 308.8, y: 356.4), control1: .init(x: 314.1, y: 357.2), control2: .init(x: 313.2, y: 357.5))
        p.addCurve(to: .init(x: 265.6, y: 368.4), control1: .init(x: 304.8, y: 355.3), control2: .init(x: 295.7, y: 357.8))
        p.addCurve(to: .init(x: 224.8, y: 389), control1: .init(x: 227.5, y: 381.8), control2: .init(x: 227.5, y: 381.8))
        p.addCurve(to: .init(x: 222, y: 404.9), control1: .init(x: 223.3, y: 393), control2: .init(x: 222.1, y: 400.1))
        p.addCurve(to: .init(x: 224, y: 428.3), control1: .init(x: 222, y: 409.7), control2: .init(x: 222.9, y: 420.2))
        p.addCurve(to: .init(x: 226.2, y: 451.1), control1: .init(x: 225.1, y: 436.4), control2: .init(x: 226.1, y: 446.7))
        p.addCurve(to: .init(x: 224.8, y: 464), control1: .init(x: 226.2, y: 455.5), control2: .init(x: 225.6, y: 461.3))
        p.addCurve(to: .init(x: 219.8, y: 472.6), control1: .init(x: 223.9, y: 466.7), control2: .init(x: 221.7, y: 470.6))
        p.addCurve(to: .init(x: 208, y: 478.9), control1: .init(x: 218, y: 474.6), control2: .init(x: 212.7, y: 477.5))
        p.addCurve(to: .init(x: 195, y: 481.9), control1: .init(x: 203.4, y: 480.4), control2: .init(x: 197.5, y: 481.7))
        p.addCurve(to: .init(x: 188.9, y: 479), control1: .init(x: 192, y: 482.1), control2: .init(x: 189.9, y: 481.1))
        p.addCurve(to: .init(x: 184.2, y: 463), control1: .init(x: 188.1, y: 477.3), control2: .init(x: 186, y: 470.1))
        p.addCurve(to: .init(x: 178.7, y: 433.6), control1: .init(x: 182.5, y: 455.9), control2: .init(x: 180, y: 442.7))
        p.addCurve(to: .init(x: 178.5, y: 402.5), control1: .init(x: 176.9, y: 420.3), control2: .init(x: 176.8, y: 414.2))
        p.addCurve(to: .init(x: 183.3, y: 382.5), control1: .init(x: 179.6, y: 394.5), control2: .init(x: 181.8, y: 385.5))
        p.addCurve(to: .init(x: 189.7, y: 374.1), control1: .init(x: 184.9, y: 379.4), control2: .init(x: 187.7, y: 375.6))
        p.addCurve(to: .init(x: 195.1, y: 368.7), control1: .init(x: 191.7, y: 372.5), control2: .init(x: 194.1, y: 370.1))
        p.addCurve(to: .init(x: 189.6, y: 355.6), control1: .init(x: 196.9, y: 366.2), control2: .init(x: 196.9, y: 366.2))
        p.addCurve(to: .init(x: 175.5, y: 325.6), control1: .init(x: 182.9, y: 345.9), control2: .init(x: 181.7, y: 343.2))
        p.addCurve(to: .init(x: 162.5, y: 277.7), control1: .init(x: 170, y: 310.3), control2: .init(x: 167.4, y: 300.4))
        p.addCurve(to: .init(x: 150.3, y: 218.1), control1: .init(x: 159.1, y: 261.9), control2: .init(x: 153.6, y: 235.1))
        p.addCurve(to: .init(x: 138.9, y: 159.1), control1: .init(x: 146.9, y: 201), control2: .init(x: 141.8, y: 174.5))
        p.addCurve(to: .init(x: 132.6, y: 120.1), control1: .init(x: 136.1, y: 143.7), control2: .init(x: 133.2, y: 126.2))
        p.addCurve(to: .init(x: 132.6, y: 98.7), control1: .init(x: 132, y: 114.1), control2: .init(x: 132, y: 104.4))
        p.addCurve(to: .init(x: 136.6, y: 80.7), control1: .init(x: 133.3, y: 93), control2: .init(x: 135.1, y: 84.9))
        p.addCurve(to: .init(x: 144.9, y: 66.3), control1: .init(x: 138.2, y: 76.5), control2: .init(x: 141.9, y: 70))
        p.addCurve(to: .init(x: 160.4, y: 57.1), control1: .init(x: 149.5, y: 60.6), control2: .init(x: 152, y: 59.1))
        p.addCurve(to: .init(x: 192.8, y: 58.3), control1: .init(x: 168.1, y: 55.3), control2: .init(x: 175.7, y: 55.6))
        p.addCurve(to: .init(x: 232.7, y: 65.7), control1: .init(x: 205.1, y: 60.3), control2: .init(x: 223.1, y: 63.6))
        p.addCurve(to: .init(x: 255.3, y: 74.1), control1: .init(x: 245.6, y: 68.5), control2: .init(x: 251.5, y: 70.6))
        p.addCurve(to: .init(x: 263.6, y: 85.7), control1: .init(x: 258.1, y: 76.7), control2: .init(x: 261.8, y: 81.9))
        p.addCurve(to: .init(x: 272, y: 117.4), control1: .init(x: 265.9, y: 90.7), control2: .init(x: 268.3, y: 99.7))
        p.addCurve(to: .init(x: 284.7, y: 180.4), control1: .init(x: 274.9, y: 131.1), control2: .init(x: 280.6, y: 159.4))
        p.addCurve(to: .init(x: 294.9, y: 232.7), control1: .init(x: 288.8, y: 201.4), control2: .init(x: 293.4, y: 225))
        p.addCurve(to: .init(x: 296.8, y: 251.4), control1: .init(x: 296.3, y: 240.5), control2: .init(x: 297.2, y: 248.9))
        p.addCurve(to: .init(x: 292.6, y: 257.1), control1: .init(x: 296.4, y: 254.1), control2: .init(x: 294.7, y: 256.4))
        p.addCurve(to: .init(x: 287.8, y: 263.4), control1: .init(x: 290.7, y: 257.8), control2: .init(x: 288.6, y: 260.6))
        p.addLine(to: .init(x: 286.5, y: 268.5))
        p.closeSubpath()
        return p
    }()

    /// band
    static let band: Path = {
        var p = Path()
        p.move(to: .init(x: 173.9, y: 278.1))
        p.addCurve(to: .init(x: 168.6, y: 265.5), control1: .init(x: 169.8, y: 270.9), control2: .init(x: 167.9, y: 266.5))
        p.addCurve(to: .init(x: 174.2, y: 263.7), control1: .init(x: 169.2, y: 264.7), control2: .init(x: 171.7, y: 263.9))
        p.addCurve(to: .init(x: 186.1, y: 266.3), control1: .init(x: 176.7, y: 263.5), control2: .init(x: 182, y: 264.7))
        p.addCurve(to: .init(x: 198, y: 270.6), control1: .init(x: 190.1, y: 267.9), control2: .init(x: 195.5, y: 269.9))
        p.addCurve(to: .init(x: 209.3, y: 270.8), control1: .init(x: 200.5, y: 271.4), control2: .init(x: 205.6, y: 271.5))
        p.addCurve(to: .init(x: 235.8, y: 262.5), control1: .init(x: 213, y: 270.2), control2: .init(x: 224.9, y: 266.4))
        p.addCurve(to: .init(x: 292.1, y: 241.7), control1: .init(x: 246.7, y: 258.5), control2: .init(x: 272, y: 249.1))
        p.addCurve(to: .init(x: 361.6, y: 216.1), control1: .init(x: 312.2, y: 234.3), control2: .init(x: 343.5, y: 222.8))
        p.addCurve(to: .init(x: 406.9, y: 199.9), control1: .init(x: 379.7, y: 209.5), control2: .init(x: 400.1, y: 202.2))
        p.addCurve(to: .init(x: 426.5, y: 194.9), control1: .init(x: 413.7, y: 197.6), control2: .init(x: 422.5, y: 195.4))
        p.addCurve(to: .init(x: 437.6, y: 195.8), control1: .init(x: 430.4, y: 194.4), control2: .init(x: 435.4, y: 194.9))
        p.addCurve(to: .init(x: 450.1, y: 210.8), control1: .init(x: 440.5, y: 197.1), control2: .init(x: 443.7, y: 200.9))
        p.addCurve(to: .init(x: 458, y: 226.1), control1: .init(x: 455.4, y: 219.1), control2: .init(x: 458.4, y: 224.8))
        p.addCurve(to: .init(x: 449.1, y: 231.5), control1: .init(x: 457.5, y: 227.8), control2: .init(x: 456.1, y: 228.6))
        p.addCurve(to: .init(x: 381.7, y: 256.3), control1: .init(x: 444.5, y: 233.4), control2: .init(x: 414.2, y: 244.6))
        p.addCurve(to: .init(x: 295.2, y: 287.8), control1: .init(x: 349.2, y: 268.1), control2: .init(x: 310.3, y: 282.2))
        p.addCurve(to: .init(x: 250, y: 301.7), control1: .init(x: 274.5, y: 295.4), control2: .init(x: 263.4, y: 298.8))
        p.addCurve(to: .init(x: 218.6, y: 304.8), control1: .init(x: 235, y: 305), control2: .init(x: 230.3, y: 305.5))
        p.addCurve(to: .init(x: 196.5, y: 300.4), control1: .init(x: 208.7, y: 304.2), control2: .init(x: 202.5, y: 303))
        p.addCurve(to: .init(x: 184.3, y: 293), control1: .init(x: 192, y: 298.4), control2: .init(x: 186.5, y: 295.1))
        p.addCurve(to: .init(x: 173.9, y: 278.1), control1: .init(x: 182.1, y: 290.9), control2: .init(x: 177.4, y: 284.2))
        p.closeSubpath()
        return p
    }()
}

#Preview {
    BaraaAILogo()
        .foregroundStyle(.white)
        .frame(width: 160, height: 160)
        .padding(30)
        .background(Color.pulseTeal, in: .circle)
}
