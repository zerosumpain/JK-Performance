import Observation
import SafariServices
import SwiftUI

/// Stripe Checkout and the Customer Portal open in an in-app Safari sheet
/// (stripe.md, Apps). Close calls `onDone`: a sheet doesn't dismiss itself.
struct SafariSheet: UIViewControllerRepresentable {
    let url: URL
    let onDone: () -> Void

    func makeUIViewController(context: Context) -> SFSafariViewController {
        let controller = SFSafariViewController(url: url)
        controller.dismissButtonStyle = .close
        controller.preferredControlTintColor = UIColor(JK.text)
        controller.preferredBarTintColor = UIColor(JK.bg)
        controller.delegate = context.coordinator
        return controller
    }

    func updateUIViewController(_ controller: SFSafariViewController, context: Context) {}

    func makeCoordinator() -> Coordinator { Coordinator(onDone: onDone) }

    final class Coordinator: NSObject, SFSafariViewControllerDelegate {
        let onDone: () -> Void
        init(onDone: @escaping () -> Void) { self.onDone = onDone }
        func safariViewControllerDidFinish(_ controller: SFSafariViewController) { onDone() }
    }
}

/// `jkperformance://billing?status=…` links as they arrive (JKPerformanceApp's
/// onOpenURL). Membership watches `arrival` to close the browser.
@Observable
@MainActor
final class BillingLinks {
    static let shared = BillingLinks()

    struct Arrival: Equatable {
        let status: BillingReturn
        /// Counts arrivals, so the same status twice is still a change.
        let id: Int
    }

    private(set) var arrival: Arrival?

    func arrive(_ status: BillingReturn) {
        arrival = Arrival(status: status, id: (arrival?.id ?? 0) + 1)
    }
}

extension PaymentsStatus {
    /// GET /api/payments?platform=ios. A server from before payments answers
    /// 404: that is payments off.
    @MainActor
    static func load() async throws -> PaymentsStatus {
        do {
            return try await APIClient.shared.get("/api/payments", query: ["platform": "ios"])
        } catch let error as APIError where error.status == 404 {
            return .off
        }
    }
}
