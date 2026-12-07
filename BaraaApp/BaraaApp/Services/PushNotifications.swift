import Foundation
import UIKit
#if canImport(FirebaseCore) && canImport(FirebaseMessaging)
import FirebaseCore
import FirebaseMessaging
#endif

// MARK: - الإشعارات الفورية من الخادم (Firebase Cloud Messaging)
// Apps Script يرسل عند كل إرسال لنموذج التنفيذ أو الجودة إلى موضوع الفريق في FCM،
// وFCM يوصله عبر APNs حتى والتطبيق مغلق.
//
// الصلاحيات تُطبَّق بالاشتراك في المواضيع:
//  - المشرف ← "baraa_all" فقط
//  - المستشار ← موضوع لكل فريق مسند إليه (فرق مراحله + فرقه المنفردة)
// والخادم يرسل بالشرط: 'team_<hex>' in topics || 'baraa_all' in topics
//
// يعمل تلقائياً بعد إضافة حزمة FirebaseMessaging وملف GoogleService-Info.plist —
// بدونهما يبقى غير نشط ويتولى ActivityNotifier الإشعارات المحلية.

@MainActor
final class PushNotifications: NSObject {
    static let shared = PushNotifications()

    /// موضوع المشرفين: يصلهم كل إدخال
    static let adminTopic = "baraa_all"

    /// نشط = الجهاز مسجّل في FCM ومشترك في مواضيع الحساب الحالي.
    /// عندها تُغني الإشعارات الفورية عن الإشعارات المحلية فلا يتكرر الإشعار.
    private(set) var isActive = false

    private var hasToken = false
    private var currentUser: AppUser?
    private let topicsKey = "baraa_push_topics"

    private override init() {}

    /// موضوع الفريق: أسماء المواضيع في FCM لا تقبل العربية — تُرمَّز بايتات UTF-8 ست عشرياً
    /// (نفس الترميز في _teamTopic بـ apps-script.js)
    nonisolated static func topic(forTeam team: String) -> String {
        "team_" + Data(team.trimmingCharacters(in: .whitespacesAndNewlines).utf8)
            .map { String(format: "%02x", $0) }
            .joined()
    }

    /// المواضيع المطلوبة لحساب — بلا حساب: لا شيء
    static func topics(for user: AppUser?) -> Set<String> {
        guard let user else { return [] }
        guard let teams = user.allowedTeamNames else { return [adminTopic] }
        return Set(teams.map(topic(forTeam:)))
    }

    // MARK: - الإعداد

    func configure(_ application: UIApplication) {
        #if canImport(FirebaseCore) && canImport(FirebaseMessaging)
        guard Bundle.main.path(forResource: "GoogleService-Info", ofType: "plist") != nil else {
            print("ℹ️ [Push] GoogleService-Info.plist غير موجود — الإشعارات الفورية معطّلة")
            return
        }
        FirebaseApp.configure()
        Messaging.messaging().delegate = self
        application.registerForRemoteNotifications()
        #endif
    }

    func didRegister(deviceToken: Data) {
        #if canImport(FirebaseCore) && canImport(FirebaseMessaging)
        guard FirebaseApp.app() != nil else { return }
        Messaging.messaging().apnsToken = deviceToken
        #endif
    }

    // MARK: - مزامنة المواضيع مع صلاحيات الحساب

    /// يشترك في مواضيع الحساب ويلغي ما عداها — يُستدعى عند الدخول/الخروج وتغيّر النطاق أو الفرق
    func syncTopics(for user: AppUser?) async {
        currentUser = user
        #if canImport(FirebaseCore) && canImport(FirebaseMessaging)
        guard FirebaseApp.app() != nil, hasToken else {
            isActive = false
            return
        }
        let desired = Self.topics(for: user)
        let current = Set(UserDefaults.standard.stringArray(forKey: topicsKey) ?? [])
        guard desired != current || !isActive else { return }

        var subscribed = current
        var failed = false
        // الإلغاء أولاً: لا يبقى الجهاز مشتركاً في فرق خرجت من الصلاحية
        for topic in current.subtracting(desired) {
            do {
                try await Messaging.messaging().unsubscribe(fromTopic: topic)
                subscribed.remove(topic)
            } catch {
                failed = true
                print("⚠️ [Push] فشل إلغاء الاشتراك في \(topic): \(error.localizedDescription)")
            }
        }
        for topic in desired.subtracting(current) {
            do {
                try await Messaging.messaging().subscribe(toTopic: topic)
                subscribed.insert(topic)
            } catch {
                failed = true
                print("⚠️ [Push] فشل الاشتراك في \(topic): \(error.localizedDescription)")
            }
        }
        UserDefaults.standard.set(Array(subscribed), forKey: topicsKey)
        // أي فشل يُبقي الإشعارات المحلية عاملة حتى تنجح المزامنة التالية
        isActive = user != nil && !failed && subscribed == desired
        #else
        isActive = false
        #endif
    }
}

#if canImport(FirebaseCore) && canImport(FirebaseMessaging)
extension PushNotifications: MessagingDelegate {
    nonisolated func messaging(_ messaging: Messaging, didReceiveRegistrationToken fcmToken: String?) {
        Task { @MainActor in
            self.hasToken = fcmToken != nil
            // الاشتراك ينتظر جاهزية رمز FCM — أعد المزامنة للحساب الحالي
            await self.syncTopics(for: self.currentUser)
        }
    }
}
#endif
