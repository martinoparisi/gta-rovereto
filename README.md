# MALAPACE — Rovereto

Open world d'azione 3D ambientato a **Rovereto (TN)**, costruito con **Three.js** e dati geografici reali di OpenStreetMap e Terrain Tiles. Si apre direttamente dal browser con un doppio clic su `dist/index.html`, senza server locale.

> Tutti i personaggi, le fazioni, i dialoghi e le vicende sono originali e di fantasia.

## Caratteristiche principali

- **Mappa reale di Rovereto** (`data/map.json`, ~1,2 MB):
  - terreno da quote reali (DEM) a doppia risoluzione (griglia larga per le montagne della Vallagarina, griglia fine per il centro abitato);
  - edifici estrusi dalle impronte OpenStreetMap, strade con incroci, marciapiedi, ponti, semafori, corsi d'acqua (Adige, Leno) e ferrovia;
  - alberi, parchi, cipressi, vigneti e meleti;
  - monumenti riconoscibili: cupola del **Mart**, **Campana dei Caduti** (*Maria Dolens*, che suona alle 21:30 di gioco), **Ossario di Castel Dante**, fontane con zampilli e **Stazione** con treni regionali in transito sui due binari reali.
- **Due protagonisti giocabili**: **Nico Valduga** e **Giada** (cambio rapido con `Z` dopo lo sblocco nella storia).
- **Storia e attività**:
  - 7 missioni principali (*Binario 1*, *Rosso Mart*, *Tabaccheria*, *Il pacco*, *Il Ragno*, *Colpo al Mart*, *Castel Pradaglia*);
  - attività secondarie: sfida a tempo *Giro del Leno*, consegne con la *Pizzeria Leno*, corse in taxi, rapine, armeria, bar, carrozzerie, vendita auto a Bepi (sfasciacarrozze), rifugi e **20 gettoni** collezionabili.
- **Veicoli e radio**:
  - 10 modelli procedurali con fisica arcade, danni, incendi ed esplosioni: *Pantera*, *Brezza*, *Stella*, *Ventura SW*, *Furia GT*, *Toro 4x4*, *Mulo furgone*, *Polizia*, *Taxi* e lo scooter *Lampo 125*;
  - 5 radio procedurali WebAudio: *Radio Quercia* (italo disco), *Adige Techno*, *Radio Pace* (lofi), *Lagarina Folk* (valzer e balli) e *Radio Neve* (campanelli di dicembre).
- **Armi e combattimento**: pugni, pistola, mitraglietta, fucile a pompa, fucile d'assalto e granate; ruota delle armi, riparo, traccianti, danni localizzati e fuoco dai veicoli (pistola e mitraglietta).
- **Mondo vivo**: traffico su corsie reali con pathfinding A\*, pedoni sui marciapiedi, testimoni che chiamano la polizia, livello ricercato da 0 a 5 stelle (posti di blocco ed elicottero), treni regionali e feed social *"Piazza"* accessibile dallo smartphone (`T`).
- **Ciclo giorno/notte e meteo**: giornata da 48 minuti reali (1 s = 30 s di gioco), luci notturne su finestre, fari e lampioni, 6 condizioni meteo (`sereno`, `nuvoloso`, `pioggia`, `nebbia`, `temporale`, `neve`).
- **Zero asset esterni**: grafica, texture, effetti sonori e musica sono generati proceduralmente; voci opzionali tramite sintesi vocale del browser.
- **Impostazioni e salvataggi**: 3 preset grafici (*Bassa*, *Media*, *Alta*), salvataggio automatico/manuale e preferenze persistiti in `localStorage`.

## Avvio rapido

Se vuoi solo giocare, apri direttamente [dist/index.html](dist/index.html) in un browser moderno con accelerazione WebGL (non serve alcun server).

## Sviluppo e script npm

Richiede **Node.js**.

```bash
npm install
```

| Comando | Descrizione |
| --- | --- |
| `npm run build` | Impacchetta `src/main.js` e copia `src/index.html` in `dist/` (bundle IIFE minificato, ~2 MB) |
| `npm run dev` | Avvia `esbuild` in modalità `--watch` con sourcemap inline |
| `npm run data` | Genera `data/map.json` dai dati OSM e dalle quote Terrain Tiles (i file grezzi vengono memorizzati in `data/raw/`; cancellali per forzare il riscaricamento) |
| `npm run smoke` | Esegue il collaudo automatico in Chromium headless con Playwright (completa la missione 1, testa il cambio personaggio e verifica assenza di errori) |

Per la prima esecuzione del collaudo automatico:

```bash
npx playwright install chromium
npm run build && npm run smoke
```

## Comandi

### Tastiera e mouse

| Tasto | Azione |
| --- | --- |
| `W` `A` `S` `D` | Muoviti / guida |
| `Mouse` | Camera |
| `Shift` | Corri |
| `Spazio` | Salta / freno a mano |
| `C` | Accovacciati |
| `Q` | Riparo (a piedi) / cambia radio (in auto) |
| `F` | Sali / scendi / ruba veicolo |
| `Tasto destro` | Mira |
| `Tasto sinistro` | Spara / pugno |
| `R` | Ricarica |
| `1`–`6`, rotella | Cambia arma |
| `Tab` (tieni) | Ruota delle armi |
| `E` | Azione / clacson / sirena |
| `V` | Visuale |
| `X` | Guarda indietro |
| `M` | Mappa |
| `T` | Telefono |
| `Z` | Cambia personaggio |
| `Esc` / `P` | Pausa |

### Gamepad

Supporta controller con mappatura standard: levette per movimento e camera; `RT`/`LT` acceleratore e freno (o sparo e mira); `A` corri / freno a mano; `X` salto; `Y` sali/scendi; `B` ricarica / riparo; `LB` (tenuto) ruota delle armi; croce direzionale per telefono, cambio personaggio e radio.

## Struttura del progetto

```text
.
├── data/
│   ├── map.json          # Mappa compilata e inclusa nel bundle
│   └── raw/              # Cache dei download grezzi OSM (.osm) e DEM (.png)
├── dist/
│   ├── index.html        # Entry point pronto per il doppio clic
│   └── game.js           # Bundle generato da esbuild
├── src/
│   ├── main.js           # Avvio, menu, ciclo di gioco, preset grafici, culling
│   ├── g.js              # Stato globale condiviso
│   ├── data.js           # Decodifica di data/map.json
│   ├── util.js           # Utility matematiche, RNG e griglie spaziali
│   ├── terrain.js        # Terreno DEM, fiumi e texture uso del suolo
│   ├── city.js           # Edifici estrusi da OSM, tetti e collisioni
│   ├── roads.js          # Strade, incroci, ponti, semafori e pathfinding A*
│   ├── landmarks.js      # Mart, Campana dei Caduti, Ossario, fontane
│   ├── nature.js         # Alberi, boschi, cipressi, vigneti e meleti
│   ├── train.js          # Treni regionali sulla linea ferroviaria reale
│   ├── sky.js            # Cielo procedurale, ciclo giorno/notte e meteo
│   ├── textures.js       # Texture procedurali su canvas
│   ├── fx.js             # Particelle, traccianti ed esplosioni
│   ├── audio.js          # Sintesi WebAudio, effetti, sirene e 5 radio
│   ├── human.js          # Modelli umani procedurali e animazioni
│   ├── vehicle.js        # Modelli veicoli, fisica arcade e danni
│   ├── weapons.js        # Raycast armi, corpo a corpo, granate ed esplosioni
│   ├── player.js         # Controllo di Nico e Giada e camera in terza persona
│   ├── npc.js            # Traffico, pedoni, polizia, ricercato ed elicottero
│   ├── missions.js       # 7 missioni principali, attività secondarie e salvataggi
│   ├── hud.js            # HUD, minimappa GPS, mappa, telefono e menu
│   ├── input.js          # Tastiera, mouse (pointer lock) e gamepad
│   └── index.html        # Markup e stili dell'interfaccia
├── tools/
│   ├── build.mjs         # Build esbuild + copia di index.html in dist/
│   ├── data.mjs          # Pipeline di download e conversione OSM/DEM -> map.json
│   └── smoke.mjs         # Test automatico end-to-end con Playwright
└── package.json
```

## Dipendenze

- [three](https://threejs.org/) `0.187.0` (MIT)
- [esbuild](https://esbuild.github.io/) `0.28.2`
- [playwright](https://playwright.dev/) `^1.66.0` *(devDependency per il test `smoke`)*

## Attribuzione dati

- Dati cartografici: **© OpenStreetMap contributors** (licenza [ODbL](https://www.openstreetmap.org/copyright)).
- Modello di elevazione (quote): **Terrain Tiles** su AWS Open Data (Mapzen / Copernicus EU-DEM, SRTM).
