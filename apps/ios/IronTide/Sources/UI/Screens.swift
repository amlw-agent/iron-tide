// New game, war diary, settings and the battle board.
import SwiftUI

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
                .frame(maxWidth: 620)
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
                side("Attacking · \(store.powerName(battle.attacker))", battle.attacker, battle.attUnits)
                side("Defending · \(store.powerName(battle.defender))", battle.defender, battle.defUnits)
            }
            Text("Each unit hits on its number or lower (d10).").font(.caption2).foregroundStyle(Theme.dim)
            if let r = battle.last { round(r) }
        }
        .padding(16)
    }

    private var actions: some View { controls.padding([.horizontal, .bottom], 16) }

    private func side(_ title: String, _ owner: String, _ units: [BattleVM.Units]) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(.subheadline.weight(.semibold))
            Rectangle().fill(store.color(owner)).frame(height: 2)
            if units.isEmpty { Text("None left").font(.caption).foregroundStyle(Theme.dim) }
            ForEach(units) { u in
                HStack(spacing: 8) {
                    PieceIcon(owner: u.owner, type: u.type, size: 22)
                    Text("\(u.n)× \(u.label)\(u.damaged ? " (damaged)" : "")").font(.caption)
                    Spacer()
                    Text(u.need > 0 ? "≤\(u.need)" : "—").font(.caption.monospacedDigit().bold()).foregroundStyle(Theme.brass)
                }
            }
        }.frame(maxWidth: .infinity, alignment: .leading)
    }

    private func round(_ r: BattleVM.Round) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Round \(r.n)").font(.headline)
            // anti-air, shore bombardment and first strikes, which can settle a battle before the main volley
            ForEach(r.pre) { e in
                dice(e.label, e.dice, lost: e.lost, who: e.attacker ? "Defender lost" : "Attacker lost")
            }
            dice("Attacker dice", r.att, lost: r.defLost, who: "Defender lost")
            dice("Defender dice", r.def, lost: r.attLost, who: "Attacker lost")
        }
    }

    private func dice(_ title: String, _ rolls: [BattleVM.Die], lost: String, who: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(.caption.weight(.semibold))
            if rolls.isEmpty { Text("No dice").font(.caption).foregroundStyle(Theme.dim) }
            else { LazyVGrid(columns: [GridItem(.adaptive(minimum: 38), spacing: 6)], alignment: .leading, spacing: 6) {
                ForEach(rolls) { d in
                    VStack(spacing: 0) {
                        Text("\(d.roll)").font(.headline.monospacedDigit())
                        Text("≤\(d.need)").font(.system(size: 9))
                    }
                    .frame(width: 38, height: 38)
                    .background(d.hit ? Theme.bad : Theme.ink3, in: .rect(cornerRadius: 8))
                    .accessibilityLabel("Rolled \(d.roll), needed \(d.need), \(d.hit ? "hit" : "miss")")
                }
            } }
            Text("\(who): \(lost)").font(.caption).foregroundStyle(Theme.dim)
        }
    }

    private var controls: some View {
        HStack {
            if battle.pending {
                Button { store.send(["kind": "fight", "loc": battle.loc, "mode": "all"]) } label: { Text(battle.round > 0 ? "Fight to the end" : "Begin battle").frame(maxWidth: .infinity) }.buttonStyle(.brassProminent)
                Button("One round") { store.send(["kind": "fight", "loc": battle.loc, "mode": "round"]) }.buttonStyle(.brass)
                if battle.canRetreat { Button("Retreat") { store.send(["kind": "retreat", "loc": battle.loc]) }.buttonStyle(.brass) }
            } else {
                Button { store.send(battle.next.map { ["kind": "openBattle", "loc": $0] } ?? ["kind": "closeBattle"]) } label: {
                    Text(battle.next == nil ? "Done" : "Next battle").frame(maxWidth: .infinity)
                }.buttonStyle(.brassProminent)
            }
        }
    }
}
