// New game, war diary, settings and the battle board.
import SwiftUI
import Charts

struct SetupView: View {
    let store: GameStore
    @State private var controllers: [String: String] = [:]
    @State private var toggles = ["research": true, "power_abilities": true, "loot": true, "neutral_penalty": true,
                                  "panama_canal": true, "suez_canal": true, "impassable_borders": true, "arctic_winter": true]

    private let names: [(String, String)] = [("research", "Research breakthroughs"), ("power_abilities", "Power abilities"), ("loot", "Facility loot"),
                                             ("neutral_penalty", "Neutral attack penalty"), ("panama_canal", "Panama canal"), ("suez_canal", "Suez canal"),
                                             ("impassable_borders", "Impassable terrain"), ("arctic_winter", "Arctic winter ice")]

    var body: some View {
        GeometryReader { geo in
            // sideways, the players sit beside the options so Start is on screen without scrolling
            let columns = geo.size.width >= 560 && geo.size.width > geo.size.height
            let layout = columns ? AnyLayout(HStackLayout(alignment: .top, spacing: 16)) : AnyLayout(VStackLayout(alignment: .leading, spacing: 18))
            ScrollView {
                layout {
                    VStack(alignment: .leading, spacing: 12) {
                Text("IRON TIDE").font(.system(size: 32, weight: .bold, design: .serif)).kerning(5)
                Rectangle().fill(Theme.brass).frame(width: 56, height: 2)
                Text("Five powers. One world. Hold the victory points to win.").font(.system(.title3, design: .serif)).italic().foregroundStyle(Theme.dim)
                Card {
                    ForEach(store.rules.powers) { p in
                        HStack {
                            Circle().fill(Color(hex: p.color)).frame(width: 12, height: 12)
                            VStack(alignment: .leading, spacing: 0) {
                                Text(p.name).font(.subheadline).lineLimit(1).minimumScaleFactor(0.85)
                                Text(p.team).font(.caption2).foregroundStyle(Theme.dim)
                            }
                            Spacer()
                            Picker(p.name, selection: Binding(get: { controllers[p.id] ?? "human" }, set: { controllers[p.id] = $0 })) {
                                Text("Human").tag("human")
                                Text("Bot").tag("bot")
                            }.pickerStyle(.segmented).frame(width: 128)
                        }
                    }
                }
                    }
                    VStack(alignment: .leading, spacing: 18) {
                Button { start(controllers) } label: { Text("Start game").frame(maxWidth: .infinity) }.buttonStyle(.brassProminent)
                HStack {
                    Button { controllers = [:] } label: { Text("Hotseat (all human)").frame(maxWidth: .infinity) }.buttonStyle(.brass)
                    Button { controllers = Dictionary(uniqueKeysWithValues: store.rules.powers.filter { $0.id != "G" }.map { ($0.id, "bot") }) } label: {
                        Text("Solo as Germany").frame(maxWidth: .infinity)
                    }.buttonStyle(.brass)
                }
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 230))], alignment: .leading) {
                    ForEach(names, id: \.0) { key, label in
                        Toggle(label, isOn: Binding(get: { toggles[key] ?? true }, set: { toggles[key] = $0 })).font(.subheadline).tint(Theme.brass)
                    }
                }
                Text("Coastlines and borders: Natural Earth (public domain). Textures: Poly Haven (CC0).").font(.caption2).foregroundStyle(Theme.dim)
                    }
                }
                .foregroundStyle(Theme.text)
                .padding(columns ? 16 : 24)
                .frame(maxWidth: columns ? 1000 : 560)
                .frame(maxWidth: .infinity)
            }
        }
        .background(Theme.ink)
    }

    private func start(_ c: [String: String]) {
        let all = Dictionary(uniqueKeysWithValues: store.rules.powers.map { ($0.id, c[$0.id] ?? "human") })
        store.newGame(controllers: all, toggles: toggles)
    }
}

struct DiaryView: View {
    let store: GameStore
    let entries: [DiaryVM]
    let done: () -> Void

    var body: some View {
        NavigationStack {
            List(entries) { e in
                Button {
                    if let loc = e.loc { store.focus(on: loc); store.tap(loc); done() }
                } label: {
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Circle().fill(store.color(e.power)).frame(width: 9, height: 9)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(e.text).font(.subheadline)
                            Text("\(store.powerName(e.power)) · round \(e.round)").font(.caption2).foregroundStyle(.secondary)
                        }
                    }
                }.buttonStyle(.plain)
            }
            .navigationTitle("War diary")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Done", action: done) }
        }
    }
}

struct SettingsView: View {
    let store: GameStore
    let game: GameVM
    let done: () -> Void
    @State private var confirming = false

    var body: some View {
        NavigationStack {
            Form {
                Section("Players") {
                    ForEach(store.rules.powers) { p in
                        Picker(p.name, selection: Binding(get: { game.controllers[p.id] ?? "human" }, set: { store.send(["kind": "setController", "power": p.id, "controller": $0]) })) {
                            Text("Human").tag("human")
                            Text("Bot").tag("bot")
                        }
                    }
                }
                Section {
                    Toggle("Play 3D battle scenes", isOn: Binding(get: { game.header.watch3d }, set: { store.send(["kind": "setWatch3d", "on": $0]) }))
                }
                Section {
                    Button("New game…", role: .destructive) { confirming = true }
                        .confirmationDialog("Abandon this game and start a new one?", isPresented: $confirming, titleVisibility: .visible) {
                            Button("Abandon game", role: .destructive) { done(); store.send(["kind": "quit"]) }
                        }
                }
            }
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Done", action: done) }
        }
    }
}

struct BattleBoard: View {
    let store: GameStore
    let battle: BattleVM

    var body: some View {
        GeometryReader { geo in
            let wide = geo.size.width >= 560 && geo.fold == nil
            let fold = geo.fold
            ZStack {
                Color.black.opacity(0.55).ignoresSafeArea()
                // as tall as its contents; when the window is too short, the dice scroll and the buttons stay put
                ViewThatFits(in: .vertical) {
                    VStack(spacing: 0) { content(wide: wide); actions }
                    VStack(spacing: 0) { ScrollView { content(wide: wide) }; actions }
                }
                .foregroundStyle(Theme.text)
                .frame(maxWidth: wide ? 800 : 620)
                .background(Theme.ink2, in: .rect(cornerRadius: 16))
                .clipShape(.rect(cornerRadius: 16))
                .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(Theme.line))
                .padding(12)
                // partly open, the board sits wholly on one side of the fold
                .padding(.leading, fold.map { $0.height > $0.width ? $0.maxX : 0 } ?? 0)
                .padding(.top, fold.map { $0.height > $0.width ? 0 : $0.maxY } ?? 0)
            }
        }
    }

    private func content(wide: Bool) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                VStack(alignment: .leading) {
                    Text("Battle for \(battle.name)").font(.system(.title3, design: .serif).bold())
                    Text("\(battle.amphib ? "Amphibious assault · " : "")\(battle.sea ? "Naval battle" : "Land battle")\(battle.round > 0 ? " · after round \(battle.round)" : "")")
                        .font(.caption).foregroundStyle(Theme.dim)
                }
                Spacer()
                Button("Close", systemImage: "xmark") { store.send(["kind": "closeBattle"]) }.labelStyle(.iconOnly).buttonStyle(.brass)
            }
            if let odds = battle.odds { OddsBar(odds: odds) }
            if let result = battle.result { Text(result).font(.title2.bold()).foregroundStyle(Theme.brass) }
            let layout = wide ? AnyLayout(HStackLayout(alignment: .top, spacing: 12)) : AnyLayout(VStackLayout(spacing: 10))
            layout {
                column("Attacking · \(store.powerName(battle.attacker))", battle.attacker, battle.rows.att, battle.hits.att, battle.loss.round?.att, battle.loss.multi ? battle.loss.battle?.att : nil, battle.luck.battle?.att)
                column("Defending · \(store.powerName(battle.defender))", battle.defender, battle.rows.def, battle.hits.def, battle.loss.round?.def, battle.loss.multi ? battle.loss.battle?.def : nil, battle.luck.battle?.def)
            }
            Text("Each row is one unit. It hits on its number or lower (d10): green is a hit, red a miss, fallen units are struck through.")
                .font(.caption2).foregroundStyle(Theme.dim)
            if let r = battle.last, !r.pre.isEmpty {
                ForEach(r.pre) { e in
                    Text("\(e.label): \(e.attacker ? "defender" : "attacker") lost \(e.lost)").font(.caption).foregroundStyle(Theme.brass)
                }
            }
            if battle.result != nil, let total = battle.loss.battle {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Cost of the battle").font(.subheadline.weight(.semibold))
                    lossLine("Attacker", total.att)
                    lossLine("Defender", total.def)
                }
            }
        }
        .padding(16)
    }

    private var actions: some View { controls.padding([.horizontal, .bottom], 16) }

    private func column(_ title: String, _ owner: String, _ rows: [BattleVM.Row], _ hits: BattleVM.Hits, _ round: BattleVM.Loss?, _ total: BattleVM.Loss?, _ luck: BattleVM.Luck?) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack {
                Text(title).font(.subheadline.weight(.semibold))
                Spacer()
                if battle.last != nil { Text("\(hits.round) hit\(hits.round == 1 ? "" : "s") · \(hits.total) total\(hits.wasted > 0 ? " (+\(hits.wasted) wasted)" : "")").font(.caption2.weight(.semibold)).foregroundStyle(Theme.brass) }
            }
            Rectangle().fill(store.color(owner)).frame(height: 2)
            if rows.isEmpty { Text("None left").font(.caption).foregroundStyle(Theme.dim) }
            ForEach(rows) { unitRow($0) }
            if let round { lossLine("Lost this round", round) }
            if let total { lossLine("Lost in battle", total) }
            if let luck, luck.dice > 0 { luckLine(luck) }
        }.frame(maxWidth: .infinity, alignment: .leading)
    }

    private func unitRow(_ u: BattleVM.Row) -> some View {
        let dead = u.fate == "destroyed"
        return HStack(spacing: 6) {
            PieceIcon(owner: u.owner, type: u.type, size: 20)
            Text("\(u.label)\(u.support ? " (support)" : "")").font(.caption).strikethrough(dead)
            if u.hp > 1 {
                HStack(spacing: 2) {
                    ForEach(0..<u.hp, id: \.self) { i in
                        Circle().fill(i < u.hp - u.dmg - (u.fate == "damaged" ? 1 : 0) ? Theme.brass : Color.clear).overlay(Circle().stroke(Theme.dim, lineWidth: 1)).frame(width: 6, height: 6)
                    }
                }
            }
            Spacer(minLength: 4)
            Text(u.need > 0 ? "≤\(u.need)" : "—").font(.caption2.monospacedDigit()).foregroundStyle(Theme.dim)
            ForEach(u.rolls) { d in
                HStack(spacing: 2) {
                    Text("\(d.roll)").font(.caption.monospacedDigit().bold())
                    Image(systemName: d.hit ? "checkmark" : "xmark").font(.system(size: 9, weight: .heavy))
                }
                .padding(.horizontal, 6).frame(height: 24)
                .background(d.hit ? Theme.hit.opacity(0.6) : Theme.miss.opacity(0.6), in: .rect(cornerRadius: 6))
                .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(d.hit ? Theme.hit : Theme.miss))
                .accessibilityLabel("\(u.label) rolled \(d.roll), needed \(d.need) or less, \(d.hit ? "hit" : "miss")")
            }
            if dead { Image(systemName: "xmark.circle.fill").foregroundStyle(Theme.bad).font(.caption) }
            else if u.fate == "damaged" { Text("damaged").font(.system(size: 9).bold()).foregroundStyle(Theme.brass) }
        }
        .padding(.horizontal, 6).padding(.vertical, 3)
        .background(Theme.ink3.opacity(dead ? 0.4 : 1), in: .rect(cornerRadius: 7))
        .opacity(dead ? 0.6 : 1)
    }

    private func luckLine(_ l: BattleVM.Luck) -> some View {
        let sign = l.luck > 0.05 ? "+" : ""
        return Text("Luck factor \(sign)\(String(format: "%.1f", l.luck)) · \(l.hits) hit\(l.hits == 1 ? "" : "s") from \(l.dice) dice, \(String(format: "%.1f", l.expected)) expected")
            .font(.caption).foregroundStyle(l.luck > 0.05 ? Theme.hit : l.luck < -0.05 ? Theme.miss : Theme.dim)
    }

    private func lossLine(_ title: String, _ l: BattleVM.Loss) -> some View {
        Group {
            if l.units == 0 && l.damaged == 0 { Text("\(title): no losses").foregroundStyle(Theme.dim) }
            else {
                Text("\(title): \(l.units) unit\(l.units == 1 ? "" : "s") · \(l.cost)\(Coin.glyph) · −\(l.atk) attack · −\(l.def) defence\(l.damaged > 0 ? " · \(l.damaged) damaged" : "")")
                    .foregroundStyle(Color(hex: "#ffb59b"))
            }
        }.font(.caption)
    }

    private var controls: some View {
        HStack {
            if battle.pending {
                // one round at a time: after each, the board comes back and the attacker chooses again
                Button { store.send(["kind": "fight", "loc": battle.loc, "mode": "round"]) } label: { Text(battle.round > 0 ? "Press the attack" : "Begin battle").frame(maxWidth: .infinity) }.buttonStyle(.brassProminent)
                if battle.canRetreat { Button("Retreat") { store.send(["kind": "retreat", "loc": battle.loc]) }.buttonStyle(.brass) }
                Button("Fight to the end") { store.send(["kind": "fight", "loc": battle.loc, "mode": "all"]) }.buttonStyle(.brass)
            } else {
                Button { store.send(battle.next.map { ["kind": "openBattle", "loc": $0] } ?? ["kind": "closeBattle"]) } label: {
                    Text(battle.next == nil ? "Done" : "Next battle").frame(maxWidth: .infinity)
                }.buttonStyle(.brassProminent)
            }
        }
    }
}

// MARK: - War report

struct WarReportView: View {
    let store: GameStore
    let report: WarReportVM
    let done: () -> Void
    @State private var metric = Metric.income

    enum Metric: String, CaseIterable, Identifiable {
        case income = "Income", regions = "Territories", value = "Army value", vp = "Victory points", luck = "Luck"
        var id: String { rawValue }
    }
    private static let types = ["infantry", "artillery", "tank", "aa_gun", "fighter", "bomber", "submarine", "destroyer", "cruiser", "carrier", "battleship", "transport"]
    private static let short = ["Inf", "Art", "Tank", "AA", "Ftr", "Bmb", "Sub", "DD", "CA", "CV", "BB", "TR"]
    private let axisColor = Color(hex: "#e0b050"), alliesColor = Color(hex: "#6fb1ff")

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 12) {
                    balance
                    powers
                    if let tech = report.tech { breakthroughs(tech) }
                    forces
                    if report.luck.contains(where: { $0.dice > 0 }) { luckTable }
                    trends
                }
                .padding(12)
            }
            .background(Theme.ink2)
            .foregroundStyle(Theme.text)
            .navigationTitle("War report")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Done", action: done) }
        }
        .presentationBackground(Theme.ink2)
    }

    private var balance: some View {
        let ax = report.teams.first { $0.team == "Axis" }, al = report.teams.first { $0.team == "Allies" }
        return Card {
            Text("THE BALANCE OF POWER").font(.caption.weight(.semibold)).foregroundStyle(Theme.dim)
            if let ax, let al {
                duel("Victory points (\(ax.vpToWin) to win)", ax.vp, al.vp)
                duel("Income / turn", ax.income, al.income)
                duel("Territories", ax.regions, al.regions)
                duel("Industrial facilities", ax.hubs, al.hubs)
                duel("Army value", ax.value, al.value)
                duel("Land units", ax.land, al.land)
                duel("Air units", ax.air, al.air)
                duel("Naval units", ax.sea, al.sea)
            }
        }
    }

    private func duel(_ label: String, _ a: Int, _ b: Int) -> some View {
        let t = max(1, a + b)
        return VStack(spacing: 3) {
            HStack {
                Text("\(a)").bold().foregroundStyle(axisColor)
                Spacer(); Text(label).font(.caption).foregroundStyle(Theme.dim); Spacer()
                Text("\(b)").bold().foregroundStyle(alliesColor)
            }.font(.subheadline.monospacedDigit())
            GeometryReader { g in
                HStack(spacing: 0) {
                    axisColor.frame(width: g.size.width * CGFloat(a) / CGFloat(t))
                    alliesColor.frame(width: g.size.width * CGFloat(b) / CGFloat(t))
                }
            }.frame(height: 6).clipShape(.capsule)
        }
    }

    private func cell(_ s: String, width: CGFloat = 44, bold: Bool = false, dim: Bool = false) -> some View {
        Text(s).font(.caption.monospacedDigit().weight(bold ? .semibold : .regular)).foregroundStyle(dim ? Theme.dim.opacity(0.5) : Theme.text).frame(width: width, alignment: .trailing)
    }

    private func nameCell(_ p: WarReportVM.Power) -> some View {
        HStack(spacing: 6) {
            Circle().fill(store.color(p.id)).frame(width: 10, height: 10)
            VStack(alignment: .leading, spacing: 0) {
                Text(p.name).font(.caption.weight(p.active ? .bold : .regular)).lineLimit(1)
                Text(p.team).font(.system(size: 9)).foregroundStyle(Theme.dim)
            }
        }.frame(width: 104, alignment: .leading)
    }

    private var powers: some View {
        Card {
            Text("POWERS").font(.caption.weight(.semibold)).foregroundStyle(Theme.dim)
            ScrollView(.horizontal, showsIndicators: false) {
                VStack(spacing: 6) {
                    HStack(spacing: 0) {
                        Color.clear.frame(width: 104, height: 1)
                        ForEach(["Income", "Treasury", "Land", "VP", "Hubs", "Units", "Value"], id: \.self) { cell($0, width: 58, bold: true) }
                    }
                    ForEach(report.powers) { p in
                        HStack(spacing: 0) {
                            nameCell(p)
                            cell("\(p.income)", width: 58); cell("\(p.credits)", width: 58); cell("\(p.regions)", width: 58)
                            cell("\(p.vp)", width: 58); cell("\(p.hubs)", width: 58); cell("\(p.units)", width: 58); cell("\(p.value)", width: 58)
                        }
                    }
                }
            }
        }
    }

    private func breakthroughs(_ tech: [WarReportVM.Tech]) -> some View {
        Card {
            Text("BREAKTHROUGHS").font(.caption.weight(.semibold)).foregroundStyle(Theme.dim)
            Text("A breakthrough becomes known to other powers only once it is used.").font(.caption2).foregroundStyle(Theme.dim)
            ForEach(tech) { t in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Circle().fill(store.color(t.id)).frame(width: 10, height: 10)
                    Text(store.powerName(t.id)).font(.caption.weight(.semibold)).frame(width: 90, alignment: .leading)
                    if t.known.isEmpty && t.secret.isEmpty {
                        Text(t.mine ? "No breakthroughs yet" : "Nothing revealed").font(.caption).foregroundStyle(Theme.dim)
                    } else {
                        VStack(alignment: .leading, spacing: 2) {
                            ForEach(t.known, id: \.self) { Text("\($0) · revealed").font(.caption) }
                            ForEach(t.secret, id: \.self) { Text("\($0) · secret, not yet used").font(.caption).foregroundStyle(Theme.brass) }
                        }
                    }
                    Spacer(minLength: 0)
                }
            }
        }
    }

    private var forces: some View {
        Card {
            Text("FORCES BY TYPE").font(.caption.weight(.semibold)).foregroundStyle(Theme.dim)
            ScrollView(.horizontal, showsIndicators: false) {
                VStack(spacing: 6) {
                    HStack(spacing: 0) {
                        Color.clear.frame(width: 104, height: 1)
                        ForEach(Self.short, id: \.self) { cell($0, width: 40, bold: true) }
                    }
                    ForEach(report.powers) { p in
                        HStack(spacing: 0) {
                            nameCell(p)
                            ForEach(Self.types, id: \.self) { t in
                                let n = p.byType[t] ?? 0
                                cell(n == 0 ? "·" : "\(n)", width: 40, dim: n == 0)
                            }
                        }
                    }
                }
            }
        }
    }

    private func value(_ pt: WarReportVM.Point) -> Double {
        switch metric { case .income: Double(pt.income); case .regions: Double(pt.regions); case .value: Double(pt.value); case .vp: Double(pt.vp); case .luck: pt.luck }
    }

    /// Hits scored against the hits the target numbers predicted, per power, over the whole game.
    private var luckTable: some View {
        Card {
            Text("LUCK OF THE DICE").font(.caption.weight(.semibold)).foregroundStyle(Theme.dim)
            Text("Hits scored against the hits the target numbers predicted. Positive means lucky.").font(.caption2).foregroundStyle(Theme.dim)
            ForEach(report.luck) { l in
                HStack {
                    Circle().fill(store.color(l.power)).frame(width: 9, height: 9)
                    Text(l.name).font(.caption)
                    Spacer()
                    Text("\(l.dice) dice · \(l.hits) hits · \(String(format: "%.1f", l.expected)) expected").font(.caption2).foregroundStyle(Theme.dim)
                    Text(l.dice == 0 ? "·" : "\(l.luck > 0.05 ? "+" : "")\(String(format: "%.1f", l.luck))").font(.caption.monospacedDigit().bold()).frame(minWidth: 40, alignment: .trailing)
                        .foregroundStyle(l.luck > 0.05 ? Theme.hit : l.luck < -0.05 ? Theme.miss : Theme.dim)
                }
            }
        }
    }

    private var trends: some View {
        Card {
            Text("TRENDS").font(.caption.weight(.semibold)).foregroundStyle(Theme.dim)
            Picker("Metric", selection: $metric) { ForEach(Metric.allCases) { Text($0.rawValue).tag($0) } }.pickerStyle(.segmented)
            if report.history.isEmpty {
                Text("The chart fills in as rounds are played.").font(.caption).foregroundStyle(Theme.dim)
            } else {
                Chart(report.history, id: \.key) { pt in
                    LineMark(x: .value("Round", pt.round), y: .value(metric.rawValue, value(pt)), series: .value("Power", pt.power))
                        .foregroundStyle(store.color(pt.power))
                        .interpolationMethod(.monotone)
                }
                .chartLegend(.hidden)
                .chartXAxis { AxisMarks(values: .automatic(desiredCount: 8)) { AxisGridLine(); AxisValueLabel().foregroundStyle(Theme.dim) } }
                .chartYAxis { AxisMarks { AxisGridLine(); AxisValueLabel().foregroundStyle(Theme.dim) } }
                .frame(height: 180)
                HStack(spacing: 10) {
                    ForEach(report.powers) { p in
                        HStack(spacing: 4) { Circle().fill(store.color(p.id)).frame(width: 8, height: 8); Text(p.name).font(.caption2).foregroundStyle(Theme.dim) }
                    }
                }
            }
        }
    }
}

extension WarReportVM.Point { var key: String { "\(power)\(round)" } }
