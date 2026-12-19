// About / AI use disclosure. Keep the wording in step with AboutPanel in apps/web/src/App.tsx.
import SwiftUI

struct AboutView: View {
    let onClose: () -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                Text("About this game and AI use").font(.system(size: 22, weight: .bold, design: .serif))
                Text("I built Iron Tide with Claude, an AI assistant made by Anthropic. I am a hobbyist war strategy gamer, and I have played video and board strategy games for more than 20 years, including Axis & Allies, Stellaris, the Total War series, Age of Empires II and IV, and countless tabletop games.")
                Text("I used AI because I am one person making this in my spare time. I have put real thought and care into the mechanics and the balance, and I believe long-time players of tabletop grand strategy games will find it compelling.")
                Text("Feedback is welcome. Email me at [support@irontide1942.com](mailto:support@irontide1942.com).")
                Link(destination: URL(string: "https://irontide1942.com/privacy")!) { Label("Privacy policy", systemImage: "hand.raised") }
                    .foregroundStyle(Theme.brass)
                Text("The games named above are my influences. Iron Tide is an original game and is not affiliated with them.").font(.caption).foregroundStyle(Theme.dim)
                Button(action: onClose) { Text("Close").lineLimit(1).padding(.horizontal, 16) }.buttonStyle(.brassProminent).fixedSize()
            }
            .padding(24)
            .frame(maxWidth: 560, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .foregroundStyle(Theme.text)
        .background(Theme.ink)
    }
}
