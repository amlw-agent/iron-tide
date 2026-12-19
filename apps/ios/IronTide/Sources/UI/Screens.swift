// New game, war diary, settings and the battle board.
import SwiftUI
import Charts

struct SetupView: View {
    let store: GameStore
    @State private var controllers: [String: String] = [:]
    /// The power whose ability is shown in full (web: the expandable ability on the setup screen).
    @State private var openAbility: String?
    @State private var toggles = ["research": true, "power_abilities": true, "loot": true, "neutral_penalty": true,
                                  "panama_canal": true, "suez_canal": true, "impassable_borders": true, "arctic_winter": true]

    @State private var infoOpen: String?
    /// Closes the sheet this screen is shown in (back to the home screen).
    var close: (() -> Void)? = nil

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
                VStack(alignment: .leading, spacing: 2) {
                    Text(store.rules.capitalRule.title.uppercased()).font(.caption.weight(.semibold)).foregroundStyle(Theme.dim)
                    Text(store.rules.capitalRule.text).font(.caption2).foregroundStyle(Theme.dim).fixedSize(horizontal: false, vertical: true)
                }
                Card {
                    ForEach(store.rules.powers) { p in
                        VStack(alignment: .leading, spacing: 4) {
                            HStack {
                                Circle().fill(Color(hex: p.color)).frame(width: 12, height: 12)
                                VStack(alignment: .leading, spacing: 0) {
                                    Text(p.name).font(.subheadline.weight(.semibold)).lineLimit(1).minimumScaleFactor(0.85)
                                    Text(p.team).font(.caption).foregroundStyle(Theme.dim)
                                }
                                Spacer()
                                Picker(p.name, selection: Binding(get: { controllers[p.id] ?? "human" }, set: { controllers[p.id] = $0 })) {
                                    Text("Human").tag("human")
                                    Text("Bot").tag("bot")
                                }.pickerStyle(.segmented).frame(width: 128)
                            }
                            if toggles["power_abilities"] ?? true, let ab = store.rules.abilities.first(where: { $0.id == p.id }) {
                                abilityRow(ab, open: openAbility == p.id) { openAbility = openAbility == p.id ? nil : p.id }
                            }
                        }
                    }
                }
                    }
                    VStack(alignment: .leading, spacing: 18) {
                HStack {
                    Button { controllers = [:] } label: { Text("Hotseat (all human)").frame(maxWidth: .infinity) }.buttonStyle(.brass)
                    Button { controllers = Dictionary(uniqueKeysWithValues: store.rules.powers.filter { $0.id != "G" }.map { ($0.id, "bot") }) } label: {
                        Text("Solo as Germany").frame(maxWidth: .infinity)
                    }.buttonStyle(.brass)
                }
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 230))], alignment: .leading) {
                    ForEach(store.rules.options) { o in
                        VStack(alignment: .leading, spacing: 4) {
                            HStack {
                                Toggle(o.label, isOn: Binding(get: { toggles[o.key] ?? true }, set: { toggles[o.key] = $0 })).font(.subheadline).tint(Theme.brass)
                                Button { infoOpen = infoOpen == o.key ? nil : o.key } label: { Image(systemName: "info.circle") }
                                    .buttonStyle(.plain).foregroundStyle(Theme.brass).accessibilityLabel("About \(o.label)")
                            }
                            if infoOpen == o.key { Text(o.text).font(.caption).foregroundStyle(Theme.dim).fixedSize(horizontal: false, vertical: true) }
                        }
                    }
                }
                SoloShareToggle(sharing: store.online.sharing).font(.subheadline)
                Text("Coastlines and borders: Natural Earth (public domain). Textures: Poly Haven (CC0).").font(.caption2).foregroundStyle(Theme.dim)
                    }
                }
                .foregroundStyle(Theme.text)
                .padding(columns ? 16 : 24)
                .frame(maxWidth: columns ? 1000 : 560)
                .frame(maxWidth: .infinity)
            }
            // Start is pinned under the scrolling options, so it is on screen in any sheet size (iPad page sheets
            // are taller than wide, which puts the options in one column). Web: the setup's sticky start bar.
            .safeAreaInset(edge: .bottom, spacing: 0) { startBar(compact: columns) }
        }
        .background(Theme.ink)
        .overlay(alignment: .topTrailing) {
            if let close { Button("Cancel", action: close).buttonStyle(.brass).padding(12) }
        }
    }

    private func startBar(compact: Bool) -> some View {
        Button { start(controllers) } label: {
            HStack(spacing: 10) {
                if store.starting { ProgressView().tint(Theme.ink) }
                Text(store.starting ? "Setting up the war…" : "Start game")
            }
            .frame(maxWidth: .infinity)
        }
        .buttonStyle(.brassProminent)
        .disabled(store.starting)
        .accessibilityIdentifier("startGame")
        .frame(maxWidth: 560)
        .padding(.horizontal, compact ? 16 : 24).padding(.vertical, 12)
        .frame(maxWidth: .infinity)
        .background(Theme.ink.opacity(0.96))
        .overlay(alignment: .top) { Rectangle().fill(Theme.line).frame(height: 1) }
    }

    private func start(_ c: [String: String]) {
        guard !store.starting else { return }
        let all = Dictionary(uniqueKeysWithValues: store.rules.powers.map { ($0.id, c[$0.id] ?? "human") })
        store.newGame(controllers: all, toggles: toggles)
    }

    /// A power's ability: name and a two-line summary that opens to the full text. Body-size text in the main colour, a
    /// 44 pt row, and VoiceOver reads the whole ability with its expanded or collapsed state.
    private func abilityRow(_ ab: Rules.Ability, open: Bool, toggle: @escaping () -> Void) -> some View {
        Button(action: toggle) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                (Text(ab.name + ".").fontWeight(.semibold) + Text(" " + ab.text))
                    .font(.subheadline).foregroundStyle(Theme.text).multilineTextAlignment(.leading)
                    .lineLimit(open ? nil : 2).fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 4)
                Text(open ? "Less" : "More").font(.subheadline.weight(.semibold)).underline().foregroundStyle(Theme.brass)
            }
            .frame(maxWidth: .infinity, minHeight: Tokens.minTarget + 4, alignment: .leading)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(ab.name). \(ab.text)")
        .accessibilityValue(open ? "Expanded" : "Collapsed")
        .accessibilityHint(open ? "Shows less" : "Shows the full ability")
        .accessibilityAddTraits(.isButton)
    }
}

struct DiaryView: View {
    let store: GameStore
    let diary: DiaryVM
    let done: () -> Void

    private func icon(_ kind: String) -> String {
        ["round": "diamond", "income": "dollarsign.circle", "research": "sparkles", "purchase": "hammer", "move": "arrow.right", "battle": "burst", "capture": "flag", "raid": "airplane", "deploy": "shippingbox", "industry": "gearshape", "intel": "eye"][kind] ?? "circle.fill"
    }

    /// Round 0 means the whole war; the picker walks the rounds that have entries.
    private func setRound(_ r: Int) { store.send(["kind": "diaryRound", "round": r]) }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            chip("All powers", on: diary.power == nil, color: nil) { store.send(["kind": "diaryPower", "power": ""]) }
                            ForEach(diary.powers, id: \.self) { p in
                                chip(store.powerName(p), on: diary.power == p, color: store.color(p)) { store.send(["kind": "diaryPower", "power": p]) }
                            }
                        }.padding(.vertical, 2)
                    }
                    HStack {
                        let i = diary.rounds.firstIndex(of: diary.round)
                        Button { if let i, i > 0 { setRound(diary.rounds[i - 1]) } } label: { Image(systemName: "chevron.left") }
                            .disabled(i == nil || i == 0).accessibilityLabel("Previous round")
                        Picker("Round", selection: Binding(get: { diary.round }, set: setRound)) {
                            Text("Whole war").tag(0)
                            ForEach(diary.rounds.reversed(), id: \.self) { r in Text("Round \(r)").tag(r) }
                        }.pickerStyle(.menu)
                        Button { if let i, i < diary.rounds.count - 1 { setRound(diary.rounds[i + 1]) } } label: { Image(systemName: "chevron.right") }
                            .disabled(i == nil || i == diary.rounds.count - 1).accessibilityLabel("Next round")
                        Spacer()
                        Toggle("Troop moves", isOn: Binding(get: { diary.moves }, set: { store.send(["kind": "diaryMoves", "on": $0]) })).toggleStyle(.button).font(.caption)
                    }.buttonStyle(.borderless)
                }
                if diary.turns.isEmpty { Text("Nothing to report.").foregroundStyle(.secondary) }
                ForEach(diary.turns) { t in
                    Section {
                        ForEach(t.items) { e in
                            Button {
                                if let loc = e.loc { store.focus(on: loc); store.tap(loc); done() }
                            } label: {
                                Label { Text(e.text).font(.subheadline) } icon: { Image(systemName: icon(e.kind)).foregroundStyle(.secondary) }
                            }.buttonStyle(.plain)
                        }
                    } header: {
                        HStack(spacing: 6) {
                            Circle().fill(store.color(t.power)).frame(width: 9, height: 9)
                            Text(store.powerName(t.power)); Spacer(); Text("Round \(t.round)")
                        }
                    }
                }
            }
            .navigationTitle("War diary")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Done", action: done) }
        }
    }

    private func chip(_ title: String, on: Bool, color: Color?, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 5) { if let color { Circle().fill(color).frame(width: 8, height: 8) }; Text(title).font(.caption) }
                .padding(.horizontal, 10).padding(.vertical, 6)
                .background(on ? Color.accentColor.opacity(0.25) : Color.secondary.opacity(0.12), in: Capsule())
        }.buttonStyle(.plain)
    }
}

struct SettingsView: View {
    let store: GameStore
    let game: GameVM
    let done: () -> Void
    @State private var confirming = false
    @AppStorage("animatedDice") private var animatedDice = false
    @State private var showRules = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Button("Home", systemImage: "house") { done(); store.goHome() }
                    Button("Rulebook", systemImage: "book") { showRules = true }
                }
                if game.online == nil { Section("Players") {
                    ForEach(store.rules.powers) { p in
                        Picker(p.name, selection: Binding(get: { game.controllers[p.id] ?? "human" }, set: { store.send(["kind": "setController", "power": p.id, "controller": $0]) })) {
                            Text("Human").tag("human")
                            Text("Bot").tag("bot")
                        }
                    }
                } }
                Section {
                    Toggle("Play battle scenes", isOn: Binding(get: { game.header.watch3d }, set: { store.send(["kind": "setWatch3d", "on": $0]) }))
                    Toggle("Animated dice (2D board)", isOn: $animatedDice)
                }
                if game.online == nil { Section("Gameplay sharing") { SoloShareToggle(sharing: store.online.sharing) } }
                Section {
                    if game.online != nil {
                        Button("Close game") { done(); store.online.closed(); store.send(["kind": "quit"]) }
                        Text("The game carries on on the server. Open it again from the home screen, here or on any device you sign in on.").font(.caption).foregroundStyle(Theme.dim)
                    } else {
                        Button("New game…", role: .destructive) { confirming = true }
                    }
                }
            }
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Done", action: done) }
            .overlay {
                if confirming {
                    ConfirmDialog(title: "Abandon this game and start a new one?", message: nil, confirm: "Abandon game",
                                  onConfirm: { confirming = false; done(); store.send(["kind": "quit"]) }, onCancel: { confirming = false })
                }
            }
            .sheet(isPresented: $showRules) { RulebookView { showRules = false } }
        }
    }
}

// The battle report is split into separate view types on purpose. As one tree of `some View` functions its
// generic type was so deep that building it overflowed the 1 MB main-thread stack on a phone (the simulator
// has 8 MB, so it never showed there). A named, non-generic view in between cuts the type off.
private struct BattleContent: View {
    let board: BattleBoard
    let wide: Bool
    var body: some View { board.content(wide: wide) }
}
private struct BattleSideCard: View {
    let board: BattleBoard
    let attacker: Bool
    var body: some View { board.sideCard(attacker: attacker) }
}
private struct BattleLossTiles: View {
    let board: BattleBoard
    let loss: BattleVM.Loss
    let luck: BattleVM.Luck?
    var body: some View { board.tiles(loss, luck) }
}
private struct BattleLossTile: View {
    let board: BattleBoard
    let icon: Image
    let value: Text
    let label: String
    var tone: Color?
    var sub: String?
    var body: some View { board.tile(icon, value, label, tone: tone, sub: sub) }
}
private struct BattleUnitRow: View {
    let board: BattleBoard
    let row: BattleVM.Row
    var body: some View { board.unitRow(row) }
}
private struct BattleCostTable: View {
    let board: BattleBoard
    let total: BattleVM.Sides<BattleVM.Loss>
    var body: some View { board.costTable(total) }
}
private struct BattleActions: View {
    let board: BattleBoard
    var body: some View { board.actions }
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
                    VStack(spacing: 0) { BattleContent(board: self, wide: wide); BattleActions(board: self) }
                    VStack(spacing: 0) { ScrollView { BattleContent(board: self, wide: wide) }; BattleActions(board: self) }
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

    fileprivate func content(wide: Bool) -> some View {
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
            if let result = battle.result { outcomeBanner(result) }
            else if let odds = battle.odds { OddsBar(odds: odds) }
            let layout = wide ? AnyLayout(HStackLayout(alignment: .top, spacing: 12)) : AnyLayout(VStackLayout(spacing: 10))
            layout {
                BattleSideCard(board: self, attacker: true)
                BattleSideCard(board: self, attacker: false)
            }
            Label("Each row is one unit. It hits on its number or lower (d10): green is a hit, red a miss, fallen units are struck through.", systemImage: "info.circle")
                .font(.caption2).foregroundStyle(Theme.dim)
            if let r = battle.last, !r.pre.isEmpty { events(r.pre) }
            if battle.result != nil, let total = battle.loss.battle { BattleCostTable(board: self, total: total) }
        }
        .padding(16)
    }

    // MARK: outcome banner

    private func outcomeBanner(_ result: String) -> some View {
        let (icon, tone): (String, Color) = switch result {
        case "Victory": ("flag.fill", Theme.hit)
        case "Attack repelled": ("shield.lefthalf.filled", Theme.miss)
        case "Retreat": ("arrow.uturn.backward", Theme.brass)
        default: ("burst.fill", Theme.dim)
        }
        return HStack(spacing: 12) {
            Image(systemName: icon).font(.title).foregroundStyle(tone)
            VStack(alignment: .leading, spacing: 1) {
                Text(result).font(.system(.title2, design: .serif).bold()).foregroundStyle(tone)
                Text("\(battle.round) round\(battle.round == 1 ? "" : "s") · \(store.powerName(battle.attacker)) against \(store.powerName(battle.defender))")
                    .font(.caption).foregroundStyle(Theme.dim)
            }
            Spacer()
        }
        .padding(12)
        .background(tone.opacity(0.16), in: .rect(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(tone.opacity(0.7)))
    }

    fileprivate var actions: some View { controls.padding([.horizontal, .bottom], 16) }

    fileprivate func sideCard(attacker: Bool) -> some View {
        let owner = attacker ? battle.attacker : battle.defender
        let rows = attacker ? battle.rows.att : battle.rows.def
        let hits = attacker ? battle.hits.att : battle.hits.def
        // once the battle is over, or while it is a single round, show the whole battle; otherwise this round
        let whole = battle.result != nil || !battle.loss.multi
        func side<T>(_ pair: BattleVM.Sides<T>?) -> T? { attacker ? pair?.att : pair?.def }
        let total: BattleVM.Loss? = side(battle.loss.battle)
        let thisRound: BattleVM.Loss? = side(battle.loss.round)
        let loss: BattleVM.Loss? = whole ? (total ?? thisRound) : thisRound
        let luck: BattleVM.Luck? = whole ? side(battle.luck.battle) : side(battle.luck.round)
        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Circle().fill(store.color(owner)).frame(width: 12, height: 12)
                VStack(alignment: .leading, spacing: 0) {
                    Text(store.powerName(owner)).font(.system(.headline, design: .serif))
                    Label(attacker ? "Attacking" : "Defending", systemImage: attacker ? "scope" : "shield.fill")
                        .font(.caption2.weight(.semibold)).foregroundStyle(Theme.dim).textCase(.uppercase)
                }
                Spacer()
                if battle.last != nil {
                    Label("\(hits.round) this round · \(hits.total) total\(hits.wasted > 0 ? " (+\(hits.wasted) wasted)" : "")", systemImage: "target")
                        .font(.caption2.weight(.semibold)).foregroundStyle(Theme.brass)
                }
            }
            Rectangle().fill(store.color(owner)).frame(height: 2)
            if let loss {
                sectionLabel(whole ? "Losses" : "Losses this round")
                BattleLossTiles(board: self, loss: loss, luck: luck)
                if !whole, let total {
                    Text("Whole battle: \(total.units) unit\(total.units == 1 ? "" : "s") · \(total.cost)\(Coin.glyph) · −\(total.atk) attack · −\(total.def) defence")
                        .font(.caption2).foregroundStyle(Theme.dim)
                }
            }
            sectionLabel("Units")
            if rows.isEmpty { Text("None left").font(.caption).foregroundStyle(Theme.dim) }
            ForEach(rows) { BattleUnitRow(board: self, row: $0) }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.ink.opacity(0.55), in: .rect(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Theme.line))
    }

    private func sectionLabel(_ t: String) -> some View {
        Text(t).font(.system(size: 10, weight: .bold)).kerning(1).textCase(.uppercase).foregroundStyle(Theme.dim).padding(.top, 2)
    }

    fileprivate func tiles(_ l: BattleVM.Loss, _ luck: BattleVM.Luck?) -> some View {
        // one row of equal tiles at every width (a grid wrapped the fifth onto its own line on the open Duo)
        HStack(alignment: .top, spacing: 5) {
            BattleLossTile(board: self, icon: Image(systemName: "person.fill"), value: Text("\(l.units)"), label: l.units == 1 ? "unit lost" : "units lost", tone: l.units > 0 ? Theme.miss : nil, sub: l.damaged > 0 ? "\(l.damaged) damaged" : nil)
            BattleLossTile(board: self, icon: Coin.glyph, value: Text("\(l.cost)\(Coin.glyph)"), label: "cost lost")
            BattleLossTile(board: self, icon: Image(systemName: "flame.fill"), value: Text("−\(l.atk)"), label: "attack lost")
            BattleLossTile(board: self, icon: Image(systemName: "shield.fill"), value: Text("−\(l.def)"), label: "defence lost")
            if let luck, luck.dice > 0 {
                BattleLossTile(board: self, icon: Image(systemName: "dice.fill"), value: Text("\(luck.luck > 0.05 ? "+" : "")\(String(format: "%.1f", luck.luck))"), label: "luck",
                     tone: luck.luck > 0.05 ? Theme.hit : luck.luck < -0.05 ? Theme.miss : nil,
                     sub: "\(luck.hits) hit\(luck.hits == 1 ? "" : "s") / \(String(format: "%.1f", luck.expected)) exp.")
            }
        }
        .fixedSize(horizontal: false, vertical: true)
    }

    fileprivate func tile(_ icon: Image, _ value: Text, _ label: String, tone: Color? = nil, sub: String? = nil) -> some View {
        VStack(spacing: 1) {
            icon.font(.subheadline).foregroundStyle(tone ?? Theme.brass)
            value.font(.headline.monospacedDigit()).foregroundStyle(tone ?? Theme.text)
            // one word per line, shrinking when the tile is narrow, so a word never splits (folded Duo)
            Text(label.replacingOccurrences(of: " ", with: "\n")).font(.system(size: 9, weight: .semibold)).textCase(.uppercase).foregroundStyle(Theme.dim).multilineTextAlignment(.center)
                .lineLimit(label.contains(" ") ? 2 : 1).minimumScaleFactor(0.7)
            if let sub { Text(sub).font(.system(size: 9)).foregroundStyle(Theme.dim).multilineTextAlignment(.center) }
        }
        .frame(maxWidth: .infinity, minHeight: 72, maxHeight: .infinity, alignment: .top).padding(.vertical, 6).padding(.horizontal, 2)
        .background(Theme.ink3, in: .rect(cornerRadius: 9))
        .overlay(RoundedRectangle(cornerRadius: 9).strokeBorder((tone ?? Theme.line).opacity(tone == nil ? 0.6 : 0.8)))
    }

    private func events(_ pre: [BattleVM.Opening]) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Before the main fight").font(.system(.subheadline, design: .serif).weight(.bold))
            ForEach(pre) { e in
                HStack(spacing: 10) {
                    Image(systemName: e.label.contains("Anti") ? "scope" : e.label.contains("bombard") || e.label.contains("Bombard") ? "water.waves" : "bolt.fill")
                        .foregroundStyle(Theme.brass).frame(width: 24)
                    VStack(alignment: .leading, spacing: 0) {
                        Text(e.label).font(.caption.weight(.semibold))
                        Text("\(e.attacker ? "Attacker" : "Defender") fired \(e.dice.count) · \(e.dice.filter(\.hit).count) hit\(e.dice.filter(\.hit).count == 1 ? "" : "s")").font(.caption2).foregroundStyle(Theme.dim)
                    }
                    Spacer()
                    Text(e.lost == "none" ? "no losses" : "\(e.attacker ? "defender" : "attacker") lost \(e.lost)").font(.caption).foregroundStyle(e.lost == "none" ? Theme.dim : Theme.miss)
                }
            }
        }
        .padding(12).frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.ink.opacity(0.55), in: .rect(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Theme.line))
    }

    fileprivate func signed(_ n: Int) -> String { n > 0 ? "+\(n)" : n < 0 ? "−\(-n)" : "0" }
    fileprivate func signedTone(_ n: Int) -> Color { n > 0 ? Theme.hit : n < 0 ? Theme.miss : Theme.text }

    fileprivate func costTable(_ t: BattleVM.Sides<BattleVM.Loss>) -> some View {
        let lk = battle.luck.battle
        func luckText(_ l: BattleVM.Luck?) -> String { guard let l, l.dice > 0 else { return "·" }; return "\(l.luck > 0.05 ? "+" : "")\(String(format: "%.1f", l.luck))" }
        func luckTone(_ l: BattleVM.Luck?) -> Color { guard let l else { return Theme.text }; return l.luck > 0.05 ? Theme.hit : l.luck < -0.05 ? Theme.miss : Theme.text }
        return VStack(spacing: 0) {
            Text("Cost of the battle").font(.system(.subheadline, design: .serif).weight(.bold)).frame(maxWidth: .infinity, alignment: .leading).padding(.bottom, 6)
            HStack {
                Text(store.powerName(battle.attacker)).frame(maxWidth: .infinity)
                Text("").frame(maxWidth: .infinity)
                Text(store.powerName(battle.defender)).frame(maxWidth: .infinity)
            }.font(.caption.bold()).foregroundStyle(Theme.brass).padding(.bottom, 4)
            costRow(Image(systemName: "person.fill"), "Units lost", Text("\(t.att.units)"), Text("\(t.def.units)"))
            costRow(Coin.glyph, "Cost lost", Text("\(t.att.cost)\(Coin.glyph)"), Text("\(t.def.cost)\(Coin.glyph)"))
            costRow(Image(systemName: "flame.fill"), "Attack lost", Text("−\(t.att.atk)"), Text("−\(t.def.atk)"))
            costRow(Image(systemName: "shield.fill"), "Defence lost", Text("−\(t.att.def)"), Text("−\(t.def.def)"))
            costRow(Image(systemName: "dice.fill"), "Luck factor", Text(luckText(lk?.att)), Text(luckText(lk?.def)), left: luckTone(lk?.att), right: luckTone(lk?.def))
            let net = t.def.cost - t.att.cost
            costRow(Coin.glyph, "Profit", Text(signed(net)), Text(signed(-net)), left: signedTone(net), right: signedTone(-net))
        }
        .padding(12)
        .background(Theme.ink.opacity(0.55), in: .rect(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Theme.line))
    }

    private func costRow(_ icon: Image, _ label: String, _ a: Text, _ d: Text, left: Color = Theme.text, right: Color = Theme.text) -> some View {
        VStack(spacing: 0) {
            Divider().overlay(Theme.line.opacity(0.6))
            HStack {
                a.font(.headline.monospacedDigit()).foregroundStyle(left).frame(maxWidth: .infinity)
                Label { Text(label) } icon: { icon }.font(.system(size: 10, weight: .semibold)).textCase(.uppercase).foregroundStyle(Theme.dim).frame(maxWidth: .infinity)
                d.font(.headline.monospacedDigit()).foregroundStyle(right).frame(maxWidth: .infinity)
            }.padding(.vertical, 6)
        }
    }

    fileprivate func unitRow(_ u: BattleVM.Row) -> some View {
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

    private var controls: some View {
        HStack {
            if battle.pending {
                // one round at a time: after each, the board comes back and the attacker chooses again
                Button { store.send(["kind": "fight", "loc": battle.loc, "mode": "round"]) } label: { Text(battle.round > 0 ? "Press the attack" : "Begin battle").frame(maxWidth: .infinity) }.buttonStyle(.brassProminent)
                if battle.canRetreat {
                    if battle.retreatTo.count == 1, let d = battle.retreatTo.first {
                        Button("Retreat to \(d.name)") { store.send(["kind": "retreat", "loc": battle.loc, "to": d.id]) }.buttonStyle(.brass)
                    } else {
                        Menu("Retreat to…") {
                            ForEach(battle.retreatTo) { d in Button(d.name) { store.send(["kind": "retreat", "loc": battle.loc, "to": d.id]) } }
                        }.buttonStyle(.brass)
                    }
                }
                if battle.canSubmerge > 0 {
                    Button("Submerge subs (\(battle.canSubmerge))") { store.send(["kind": "submerge", "loc": battle.loc]) }.buttonStyle(.brass)
                }
                if battle.canSubmergeDef > 0 {
                    Button("Defender subs dive (\(battle.canSubmergeDef))") { store.send(["kind": "submerge", "loc": battle.loc, "side": "defender"]) }.buttonStyle(.brass)
                }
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
    @State private var openTech: String?

    enum Metric: String, CaseIterable, Identifiable {
        case income = "Income", regions = "Territories", value = "Army value", vp = "Victory points", luck = "Luck"
        var id: String { rawValue }
    }
    private static let types = ["infantry", "artillery", "tank", "aa_gun", "mobile_aa_gun", "fighter", "bomber", "submarine", "destroyer", "cruiser", "carrier", "battleship", "transport"]
    private static let short = ["Inf", "Art", "Tank", "AA", "Ftr", "Bmb", "Sub", "DD", "CA", "CV", "BB", "TR"]
    private let axisColor = Color(hex: Tokens.teams["Axis"]!), alliesColor = Color(hex: Tokens.teams["Allies"]!), teamEdge = Color(hex: Tokens.teams["edge"]!)

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 12) {
                    if let roster = store.game?.online?.roster { RosterCard(store: store, roster: roster) }
                    balance
                    powers
                    if report.abilities == true { abilitiesCard }
                    if let tech = report.tech { breakthroughs(tech) }
                    forces
                    if let pr = report.profit, pr.contains(where: { $0.battles > 0 || $0.loot > 0 }) { profitTable(pr) }
                    if report.luck.contains(where: { $0.dice > 0 }) { luckTable }
                    if let rc = report.recaps, !rc.cards.isEmpty || !rc.regions.isEmpty { recapsCard(rc) }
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
            HStack(spacing: 6) {
                RoundedRectangle(cornerRadius: 3).fill(axisColor).frame(width: 11, height: 11).overlay(RoundedRectangle(cornerRadius: 3).stroke(teamEdge, lineWidth: 1))
                Text("AXIS").font(.caption.weight(.semibold)).foregroundStyle(Theme.dim)
                Spacer()
                Text("ALLIES").font(.caption.weight(.semibold)).foregroundStyle(Theme.dim)
                RoundedRectangle(cornerRadius: 3).fill(alliesColor).frame(width: 11, height: 11).overlay(RoundedRectangle(cornerRadius: 3).stroke(teamEdge, lineWidth: 1))
            }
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
                Text("\(a)").bold().foregroundStyle(Theme.text)
                Spacer(); Text(label).font(.caption).foregroundStyle(Theme.dim); Spacer()
                Text("\(b)").bold().foregroundStyle(Theme.text)
            }.font(.subheadline.monospacedDigit())
            GeometryReader { g in
                HStack(spacing: 0) {
                    axisColor.frame(width: g.size.width * CGFloat(a) / CGFloat(t))
                    alliesColor.frame(width: g.size.width * CGFloat(b) / CGFloat(t))
                }
            }.frame(height: 6).clipShape(.capsule).overlay(Capsule().stroke(teamEdge, lineWidth: 0.75))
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
                Text(p.capital ? p.team : "\(p.team) · capital lost").font(.system(size: 9)).foregroundStyle(p.capital ? Theme.dim : Color.red)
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

    private var abilitiesCard: some View {
        Card {
            Text("NATIONAL ABILITIES").font(.caption.weight(.semibold)).foregroundStyle(Theme.dim)
            ForEach(store.rules.abilities) { a in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Circle().fill(store.color(a.id)).frame(width: 10, height: 10)
                    Text(store.powerName(a.id)).font(.caption.weight(.semibold)).frame(width: 90, alignment: .leading)
                    Text("\(a.name). \(a.text)").font(.caption).fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 0)
                }
            }
            if let ll = report.lendLease {
                Text("Lend-Lease routes this round. US mobilisation +\(ll.bonus); this turn it would send \(ll.aid) (\(ll.ukAid) to the UK, \(ll.ruAid) to Russia).")
                    .font(.caption.weight(.semibold)).fixedSize(horizontal: false, vertical: true)
                ForEach(ll.routes) { r in
                    Text("\(r.open ? "Open" : "Cut"): \(r.name) (\(store.powerName(r.to)))\(r.open ? "" : ", \(r.why)")")
                        .font(.caption).fixedSize(horizontal: false, vertical: true)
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
                            ForEach(t.known) { techRow($0, power: t.id, secret: false) }
                            ForEach(t.secret) { techRow($0, power: t.id, secret: true) }
                        }
                    }
                    Spacer(minLength: 0)
                }
            }
        }
    }

    private func techRow(_ item: WarReportVM.Item, power: String, secret: Bool) -> some View {
        let key = power + "/" + item.id
        let open = openTech == key
        return VStack(alignment: .leading, spacing: 3) {
            Button { openTech = open ? nil : key } label: {
                HStack(spacing: 4) {
                    Text("\(item.name) · \(secret ? "secret, not yet used" : "revealed")").font(.caption)
                        .foregroundStyle(secret ? Theme.brass : Color.primary)
                    Image(systemName: open ? "chevron.up.circle.fill" : "info.circle").font(.caption).foregroundStyle(Theme.dim)
                }
            }.buttonStyle(.plain)
            if open {
                Text(item.text).font(.caption2)
                if !item.counter.isEmpty { Text(item.counter).font(.caption2).foregroundStyle(Theme.dim) }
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

    /// Net value won in battle plus credits seized from captured industrial facilities, per power.
    private func profitTable(_ rows: [WarReportVM.Profit]) -> some View {
        func s(_ n: Int) -> String { n > 0 ? "+\(n)" : n < 0 ? "−\(-n)" : "0" }
        func tone(_ n: Int) -> Color { n > 0 ? Theme.hit : n < 0 ? Theme.miss : Theme.dim }
        return Card {
            Text("TOTAL WAR PROFIT").font(.caption.weight(.semibold)).foregroundStyle(Theme.dim)
            Text("Enemy value destroyed minus your own value lost in every battle, plus credits seized by capturing industrial facilities.").font(.caption2).foregroundStyle(Theme.dim)
            ForEach(rows) { r in
                HStack {
                    Circle().fill(store.color(r.power)).frame(width: 9, height: 9)
                    Text(r.name).font(.caption)
                    Spacer()
                    Text("\(r.battles) battles · \(s(r.net)) battle · \(s(r.loot)) seized").font(.caption2).foregroundStyle(Theme.dim)
                    Text(s(r.total)).font(.caption.monospacedDigit().bold()).frame(minWidth: 40, alignment: .trailing).foregroundStyle(tone(r.total))
                }
            }
        }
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

    /// The standout battles and the most fought-over territories, worded by the engine so web, PDF and iOS match.
    private func recapsCard(_ rc: WarReportVM.Recaps) -> some View {
        Card {
            Text("BATTLE RECAPS").font(.caption.weight(.semibold)).foregroundStyle(Theme.dim)
            Text("The standout fights of the war. Luck is hits scored minus the hits the target numbers predicted.").font(.caption2).foregroundStyle(Theme.dim)
            ForEach(rc.cards) { c in
                VStack(alignment: .leading, spacing: 1) {
                    Text(c.title.uppercased()).font(.caption2).foregroundStyle(Theme.dim)
                    Text(c.place).font(.subheadline.bold())
                    Text("Round \(c.round) · \(c.headline)").font(.caption).foregroundStyle(c.tone == "good" ? Theme.hit : c.tone == "bad" ? Theme.miss : Theme.text)
                    Text(c.detail).font(.caption2).foregroundStyle(Theme.dim)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            if !rc.regions.isEmpty {
                Text("MOST CONTESTED TERRITORIES").font(.caption.weight(.semibold)).foregroundStyle(Theme.dim).padding(.top, 6)
                ForEach(rc.regions) { r in
                    VStack(alignment: .leading, spacing: 1) {
                        HStack { Text(r.place).font(.caption.bold()); Spacer(); Text("\(r.battles) battles").font(.caption.monospacedDigit().bold()) }
                        Text("\(r.rounds) rounds · \(r.dice) dice · \(r.valueLost) value lost of \(r.unitsValue) fielded · \(r.span)").font(.caption2).foregroundStyle(Theme.dim)
                        Text(r.attackers).font(.caption2).foregroundStyle(Theme.dim)
                    }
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
