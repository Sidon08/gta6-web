# Project Leonida Web-AAA — Architettura Tecnica (GTA VI: Vice City / Ocean Beach)

> **Stato:** Fase 1 — Orchestrator (Architettura & Contratti)  
> **Target Runtime:** Browser Web Moderni (60 FPS stabili, `< 16.6 ms` frame time, `< 1.5 GB` RAM+VRAM, `< 200` draw calls)  
> **Target Infrastruttura:** VM Oracle Cloud ARM64 (`linux/arm64`, 24 GB RAM, 150 GB Storage) dietro Caddy (`proxy-net`) e Portainer su `sidons.xyz`.

---

## 1. Panoramica, Pilastri & Performance Budget (60 FPS Web-AAA)

Il progetto ricrea una Vertical Slice tecnica e giocabile di **GTA VI (Vice City / Leonida — Ocean Beach & Vice Strip)** interamente lato client in TypeScript con pipeline WebGPU-first (`WebGPURenderer` + fallback trasparente `WebGL2`), fisica WASM multi-thread (`@dimforge/rapier3d-compat`), ECS data-oriented (`bitECS`) e comunicazione zero-copy tramite `SharedArrayBuffer` + `Atomics`.

### 1.1 Stack Tecnologico Bloccato

| Layer | Tecnologia | Vincolo Architetturale |
| :--- | :--- | :--- |
| **Linguaggio & Build** | TypeScript (`strict: true`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`), Vite, ES Modules | Zero `any`, zero cicli tra domini, bundle tree-shaken |
| **Rendering** | Three.js (`WebGPURenderer` con fallback automatico `WebGL2`) | ACES Filmic Tone Mapping, Bloom selettivo neon, SSR/riflessi asfalto bagnato |
| **ECS & Loop** | `bitECS` + SoA TypedArrays | Simulation loop fisso a **60 Hz** (`dt = 1/60s`) disaccoppiato dal render loop |
| **Fisica (WASM)** | `@dimforge/rapier3d-compat` in **Web Worker dedicato** | Raycast Vehicle 4 ruote + Character Controller + nuoto + ragdoll |
| **AI & Streaming** | **Web Worker AI** + **Web Worker Chunk/Procedural** | Offloading di grafo stradale, traffico, crowd pedoni, Wanted, meshing chunk |
| **Audio** | Web Audio API (`AudioContext` + `PannerNode` HRTF) | Motore procedurale legato agli RPM, sirene Doppler, ambiente, radio streaming |
| **Asset Pipeline** | Procedural-First PBR + Drop-in `AssetRegistry` (`.glb`, `.ktx2`, `.ogg`) | Cache persistente `IndexedDB` + streaming HTTP `Range` da `/assets/` |
| **Deploy** | Docker multi-stage `node:22-alpine` -> `nginx:alpine` (`linux/arm64`) | Header COOP/COEP per `SharedArrayBuffer`, `proxy-net`, zero `ports:` host |

### 1.2 Budget Prestazionale Rigoroso

| Metrica | Limite Hard (Budget) | Target Nominale (High) | Strategia di Enforcement |
| :--- | :--- | :--- | :--- |
| **Frame Time (Main Thread)** | `< 16.6 ms` | `9.5 – 13.0 ms` | Offloading fisica/AI/chunk in Worker; zero allocazioni per-frame |
| **Simulation Step (Physics + AI)** | `< 16.6 ms` (60 Hz) | `4.0 – 8.0 ms` | Fixed timestep con `maxFrameDt = 0.1 s` e `maxSubsteps = 3` |
| **Draw Calls attive** | `< 200` | `95 – 145` | GPU Instancing (`InstancedMesh`) + HLOD merged blocks + material atlas |
| **Memoria Client (RAM + VRAM)** | `< 1.5 GB` | `650 – 950 MB` | Quadtree Chunk eviction (`> 900 m`), Object Pooling, `.ktx2` compresse |
| **Garbage Collection Pauses** | `0 ms` in gameplay | Zero allocazioni hot-loop | TypedArray SoA, pool pre-allocati per vettori/particelle/proiettili |

---

## 2. Struttura Directory Completa & Matrice Ownership Swarm

### 2.1 Albero delle Directory

```text
gta6-web/
├── package.json
├── tsconfig.json
├── vite.config.ts
├── index.html
├── docs/
│   └── ARCHITECTURE.md                 # Documento architetturale (Fase 1)
├── public/
│   └── assets/
│       └── manifest.json               # Drop-in AAA manifest (.glb, .ktx2, .ogg)
├── docker/
│   ├── Dockerfile                      # Multi-stage ARM64: node:22-alpine -> nginx:alpine
│   ├── nginx.conf                      # COOP/COEP, Brotli/Gzip, Range, cache immutabile
│   └── docker-compose.yml              # Container gta6-web su proxy-net (no ports:)
├── server/                             # (Opzionale Fase 4) Fastify cloud-saves su gta6-internal
└── src/
    ├── main.ts                         # Bootstrap runtime, loop fisso 60Hz + render loop
    ├── core/
    │   ├── contracts/                  # Contratti TypeScript FROZEN in Fase 2
    │   │   ├── index.ts
    │   │   ├── types.ts
    │   │   ├── ecs.ts
    │   │   ├── engine.ts
    │   │   ├── physics.ts
    │   │   ├── world.ts
    │   │   ├── ai.ts
    │   │   ├── gameplay.ts
    │   │   ├── audio.ts
    │   │   └── ui.ts
    │   └── ecs/                        # Implementazione condivisa ECS, SAB e EventBus
    │       ├── world.ts
    │       ├── sab-layout.ts
    │       ├── command-ring.ts
    │       └── event-bus.ts
    ├── engine/                         # [Agente 1] Renderer WebGPU/WebGL2, Shaders, Meteo, Oceano
    ├── physics/                        # [Agente 2] Rapier3D WASM Worker, Veicoli, Character Controller
    ├── world/                          # [Agente 3] Ocean Beach/Vice Strip, Quadtree, PBR, AssetRegistry
    ├── ai/                             # [Agente 4] RoadGraph, Traffico, Pedoni FSM/BT, Wanted 1-5★
    ├── gameplay/                       # [Agente 5] Dual Protagonist, Armi/Balistica, Bagagliaio, Missioni
    ├── audio/                          # [Agente 6] Web Audio 3D, Motore RPM, Doppler, Radio
    ├── ui/                             # [Agente 6] HUD, Minimappa A* GPS, Weapon Wheel, Settings
    └── tests/                          # [Agente 7] Telemetria, boot test, soak test memory leak
```

### 2.2 Matrice di Ownership degli Agenti Swarm (Fase 2)

| Agente Swarm | Directory Esclusive (Scrittura) | Contratti Implementati | Dipendenze Consentite |
| :--- | :--- | :--- | :--- |
| **1. Engine & Shaders** | `src/engine/` | `IRenderEngine` | `src/core/contracts/*`, `src/core/ecs/*` |
| **2. Fisica & Veicoli** | `src/physics/` | `IPhysicsSystem` | `src/core/contracts/*`, `src/core/ecs/*` |
| **3. Mondo & Streaming** | `src/world/` | `IWorldSystem`, `IAssetRegistry` | `src/core/contracts/*`, `src/core/ecs/*` |
| **4. AI, Traffico & Polizia** | `src/ai/` | `IAISystem`, `IRoadGraph` | `src/core/contracts/*`, `src/core/ecs/*` |
| **5. Gameplay & Combattimento** | `src/gameplay/` | `IGameplaySystem` | `src/core/contracts/*`, `src/core/ecs/*` |
| **6. Audio & UI** | `src/audio/`, `src/ui/` | `IAudioSystem`, `IUISystem` | `src/core/contracts/*`, `src/core/ecs/*` |
| **7. DevOps, QA & Integratore** | `docker/`, `src/tests/`, `src/main.ts`, `vite.config.ts`, `index.html`, `public/assets/manifest.json` | Orchestrazione runtime & test | Tutti i moduli tramite contratti |

> **Regola di Isolamento:** In Fase 2 la cartella `src/core/contracts/` è **read-only**. Nessun agente può modificare i file di un altro agente.

---

## 3. Architettura ECS, Loop di Simulazione & Comunicazione Main Thread <-> Workers

### 3.1 Topologia Multi-Thread & Flusso Dati

```mermaid
flowchart LR
    subgraph MainThread["Main Thread (60-144Hz Render / 60Hz Fixed Sim)"]
        Input["Input & Camera"]
        Gameplay["Gameplay & Combat"]
        ECS["bitECS + EventBus"]
        Engine["Three.js WebGPU / WebGL2"]
        AudioUI["Web Audio 3D + HUD/GPS"]
    end

    subgraph PhysicsWorker["Web Worker: Physics (Rapier3D WASM - 60Hz)"]
        Rapier["Rapier3D World"]
        Vehicle["Raycast Vehicle Controller"]
        CharCtrl["Character / Swim / Ragdoll"]
    end

    subgraph AIWorker["Web Worker: AI Simulation (30-60Hz)"]
        RoadGraph["RoadGraph + Traffic Lights"]
        Traffic["Traffic Agents"]
        Crowd["Pedestrian FSM / BT"]
        Police["Wanted 1-5★ & Helicopter"]
    end

    subgraph ChunkWorker["Web Worker: World & Asset Streaming (Async)"]
        Quadtree["Quadtree Streaming"]
        ProcGen["Procedural PBR & Meshing"]
        AssetCache["IndexedDB + GLB/KTX2 Decoder"]
    end

    SAB[("SharedArrayBuffer\nTransformStateSAB\nWheelStateSAB\nEntityCommandSAB\nWorldHeightWaterSAB")]

    MainThread <-->|"Zero-Copy Atomics"| SAB
    PhysicsWorker <-->|"Zero-Copy Atomics"| SAB
    AIWorker <-->|"Zero-Copy Atomics"| SAB
    ChunkWorker -->|"Height/Water Lookup + Mesh Buffers"| MainThread
    ChunkWorker -->|"Collider Specs"| PhysicsWorker
```

### 3.2 Loop Disaccoppiato (60 Hz Fixed Step + Render Interpolation)

1. **Main Thread (`requestAnimationFrame`):**
   - Calcola `frameDt = Math.min((now - last) / 1000, 0.1)` per prevenire la "spiral of death".
   - Accumula `accumulator += frameDt`.
   - Finchè `accumulator >= FIXED_DT` (`1 / 60 = 0.0166667 s`, massimo 3 substep per frame):
     - Campiona input giocatore -> scrive `VehicleInput` / `CharacterInput` nel Ring Buffer `Main -> Physics`.
     - Esegue `GameplaySystem.fixedUpdate(FIXED_DT)` (cooldown armi, balistica, stato missioni, switch protagonista).
     - Esegue `WorldSystem.fixedUpdate(FIXED_DT)` e `AudioSystem.fixedUpdate(FIXED_DT)`.
     - Drena gli eventi dal Ring Buffer `Physics -> Main` (collisioni, danni, trigger zone) e `AI -> Main` (aggiornamenti Wanted, spawn/despawn traffic/pedoni) dentro `IEventBus`.
     - Decrementa `accumulator -= FIXED_DT`.
   - **Render Interpolation (`alpha = accumulator / FIXED_DT`):**
     - Legge i due slot del double-buffer in `TransformStateSAB` (`readSlot` e `prevSlot`) ed esegue `lerp` sulle posizioni e `slerp` sui quaternioni per rendering fluido a 60/120/144 Hz senza jitter.
     - Aggiorna le `InstancedMesh` matrices, la camera (Third-Person / Vehicle / Cover / Aerial Switch), gli uniform del ciclo giorno/notte/oceano e invoca `RenderEngine.render(alpha, frameDt)`.

### 3.3 `bitECS` SoA & Layout Exact `SharedArrayBuffer`

Capacità statiche pre-allocate all'avvio (`ECS_LIMITS` in `src/core/contracts/ecs.ts`):
- `MAX_ENTITIES = 8192`
- `MAX_VEHICLES = 256`
- `MAX_WHEELS_PER_VEHICLE = 4`
- `MAX_PEDESTRIANS = 512`
- `MAX_PROJECTILES = 512`

#### A. `TransformStateSAB` (Double-Buffered, Cache-Line Aligned)
- **Header (64 byte, `Int32Array`):**
  - `offset 0` (`Int32[0]`): `writeSlot` (`0` o `1`, atomic)
  - `offset 4` (`Int32[1]`): `readSlot` (`0` o `1`, atomic)
  - `offset 8` (`Int32[2]`): `physicsTick` (contatore monotono 60 Hz)
  - `offset 12` (`Int32[3]`): `physicsBusy` (`0` idle, `1` stepping)
  - `offset 16` (`Int32[4]`): `activeEntityCount`
  - `offset 20..63`: padding riservato a 64 byte (1 cache line).
- **Slot Buffer 0 & Slot Buffer 1 (`Float32Array`):**
  - Stride per entità: `10 float32` (`40 byte`): `[px, py, pz, qx, qy, qz, qw, vx, vy, vz]`.
  - Dimensione singolo slot: `8192 * 40 = 327.680 byte` (~320 KB).
  - Dimensione totale `TransformStateSAB`: `64 + 2 * 327.680 = 655.424 byte` (~640 KB).

#### B. `WheelStateSAB` (Sospensioni e Sterzo Veicoli)
- Header 64 byte + `256 veicoli * 4 ruote * 8 float32` (`[px, py, pz, qx, qy, qz, qw, compression]`).
- Dimensione totale: `64 + 256 * 4 * 32 = 32.832 byte` (~32 KB).

#### C. `EntityCommandSAB` (SPSC Lock-Free Ring Buffers)
- Quattro canali unidirezionali SPSC (Single-Producer Single-Consumer) con `head` / `tail` atomici su cache line separate (`64 byte` ciascuna):
  1. `Main -> Physics` (`1024` slot da `64 byte`)
  2. `Physics -> Main` (`1024` slot da `64 byte`)
  3. `Main -> AI` (`512` slot da `64 byte`)
  4. `AI -> Main` (`512` slot da `64 byte`)
- **Fallback Trasparente:** Se `self.crossOriginIsolated === false` (es. test locali senza proxy), `ICommandRingBuffer` ricade automaticamente su `MessageChannel` / `postMessage` con `ArrayBuffer` trasferibili utilizzando la stessa interfaccia `WorkerMessageEnvelope`.

#### D. `WorldHeightWaterSAB` (Lookup O(1) Condiviso)
- Griglia uniforme `512 x 512` su `1536m x 1536m` (risoluzione `3m` per texel) popolata dal `ChunkWorker`:
  - `height: Float32` (quota terreno/strada/ponte)
  - `waterDepth: Float32` (profondità oceano / pozzanghera)
  - `surfaceFlags: Uint8` (bitmask: asfalto, sabbia, marciapiede, acqua, ponte, interno)
- Consente a Fisica, AI e Gameplay query istantanee senza round-trip IPC.

### 3.4 `IEventBus` (Zero-Allocation)
- Coda ad anello pre-allocata per eventi tipizzati (`GameEventMap`): `collision`, `vehicle:entered`, `vehicle:exited`, `vehicle:damaged`, `weapon:fired`, `entity:damaged`, `entity:killed`, `wanted:changed`, `crime:reported`, `protagonist:switched`, `interior:entered`, `interior:exited`, `chunk:loaded`, `chunk:unloaded`, `weather:changed`, `mission:updated`.
- I payload sono copiati/emessi in strutture riusabili alla fine dello step fisso, garantendo assenza di chiusure allocate nel hot path.

---

## 4. Strategia Quadtree Chunk Streaming, Procedural-First & `AssetRegistry`

### 4.1 Topografia della Vertical Slice: Ocean Beach & Vice Strip (`1536m × 1536m`)

Coordinate mondo centrato in `(0, 0)` con estensione `X ∈ [-768, +768]`, `Z ∈ [-768, +768]`:
- **Settore Est (`X ∈ [+320, +768]`): Oceano Atlantico & Spiaggia Ocean Beach**
  - Onde Gerstner animate (4 ottave direzionali condivise su CPU/GPU per galleggiamento e nuoto), schiuma procedurale a riva, bagnasciuga sabbioso, torrette bagnino, palme animate con vertex wind shader.
- **Settore Centro-Est (`X ∈ [+60, +320]`): Vice Strip / Ocean Drive**
  - Boulevard costiero a 4 corsie + viale interno con marciapiedi, semafori sincronizzati, segnaletica stradale, Hotel Art Déco pastello (rosa/turchese/crema/corallo) con geometria a gradoni, fregi geometrici e insegne al neon emissive.
  - **2 Interni Seamless (zero loading screen):**
    1. **Ocean View Safehouse** (Hotel suite con letto salvataggio, guardaroba/switch, accesso diretto dalla strada tramite porta fisica e portal culling).
    2. **Club Malibu / Neon Lounge** (Pista da ballo, luci dinamiche interne, zona riverbero audio dedicata e vetrina trasparente verso Vice Strip).
- **Settore Centro-Ovest (`X ∈ [-140, +60]`): Canale / Baia & Causeway Bridge**
  - Ponte strallato/arcato multi-corsia navigabile sopra e sotto (barche/nuoto sotto le campate, traffico AI e inseguimenti ad alta velocità sopra).
- **Settore Ovest (`X ∈ [-768, -140]`): Downtown Vice Island**
  - Grattacieli moderni, parcheggi multipiano, svincoli stradali, distretto commerciale per test di velocità, coperture e blocchi stradali della polizia.

### 4.2 Quadtree Streaming & LOD Rings

- **Quadtree profondità 4:** `16 × 16 = 256` chunk foglia da **`96m × 96m`** ciascuno.
- **Policy di Caricamento/Scaricamento basata sulla distanza dalla camera:**
  - **`LOD0` (`0 – 180 m`):** Mesh dettagliate edifici + interni attivi (se nel frustum/portale), marciapiedi, lampioni, semafori, collider Rapier3D completi (`Trimesh`/`ConvexHull`).
  - **`LOD1` (`180 – 420 m`):** Geometrie medie + **GPU Instancing** massivo (`InstancedMesh`) per palme, lampioni, idranti, veicoli traffico e facciate modulari; collider semplificati.
  - **`LOD2` (`420 – 900 m`):** **HLOD (Hierarchical LOD)** — ogni nodo padre del Quadtree (`192m × 192m` o `384m × 384m`) espone 1 sola mesh aggregata a basso numero di triangoli con texture atlas, zero collider fisici.
  - **`Unloaded / Pooled` (`> 900 m`):** Mesh e collider restituiti ai rispettivi Object Pool (nessuna `dispose()` continua durante la guida, prevenendo stall VRAM).

### 4.3 Budget Draw Calls (`< 200`, Target `~115`)

| Categoria Render | Strategia | Draw Calls Stimate |
| :--- | :--- | :--- |
| Terreno, spiaggia & strade | Chunk fusi per anello LOD con Texture Array / Atlas | `12 – 18` |
| Edifici Art Déco & Downtown | Instanced modular facades + HLOD macro-blocchi | `24 – 36` |
| Palme, lampioni, semafori, arredo | `InstancedMesh` con culling per chunk/frustum | `10 – 16` |
| Veicoli traffico + Veicolo Player | `InstancedMesh` per telai/ruote AI + mesh hero dettagliata | `14 – 24` |
| Pedoni & Polizia | `InstancedMesh` / batched skinned crowds | `8 – 14` |
| Oceano Gerstner + SkyDome + Meteo/Pioggia | 1 mesh oceano LOD + 1 skydome + 1 instanced rain/particles | `4 – 8` |
| Neon emissive, fari, proiettili, decalcomanie | Instanced neon quads + pooled particle/bullet batch | `8 – 16` |
| Interni attivi (portale visibile) | 1-2 interni caricati solo quando vicino al portale | `6 – 12` |
| **TOTALE ATTIVO** | — | **`86 – 144` (< 200)** |

### 4.4 Procedural-First PBR & Drop-in AAA `AssetRegistry`

1. **Procedural-First (Zero Placeholder Pigri):**
   - Ogni asset (edificio Art Déco, palma, asfalto bagnato, veicolo sportivo/muscle/SUV/volante polizia, arma, personaggio) possiede una factory deterministica (`IProceduralAssetFactory<T>`) che genera geometria PBR multi-materiale e mappe procedurali (Albedo, Normal, Roughness/Metalness, Emissive Neon) su `OffscreenCanvas` / `DataTexture` nel Worker.
   - Il gioco è completo, illuminato e giocabile dal secondo 0 anche con `public/assets/` vuoto.
2. **Drop-in AAA Streaming (`AssetRegistry`):**
   - Legge `/assets/manifest.json` all'avvio.
   - Risoluzione a cascata per ogni `AssetId`:
     1. **Memory LRU Cache** (budget configurabile, default 512 MB).
     2. **IndexedDB (`gta6-asset-cache-v1`)** — cache persistente per evitare ri-download tra sessioni.
     3. **HTTP Fetch (`Accept-Ranges`)** da `/assets/<path>` (`.glb` Draco/Meshopt, `.ktx2` Basis Universal, `.ogg`).
     4. **Fallback immediato** alla factory procedurale + **hot-swap asincrono**: appena l'asset AAA termina il download e il decode su Worker, `AssetRegistry` sostituisce la mesh/texture in-place senza interrompere il frame rate.

---

## 5. Design dei Sottosistemi Core

### 5.1 Engine & Atmosphere (`src/engine/`)
- **Dual Backend:** Inizializza `WebGPURenderer` (Three.js r175+) se `navigator.gpu` e adapter sono disponibili; fallback automatico e trasparente a `WebGLRenderer` (`WebGL2`) condividendo lo stesso grafo scena e shader NodeMaterial/GLSL compatibili.
- **Look Vice City / Miami:** Tone Mapping ACES Filmic, Selective Bloom pass solo su materiali emissivi (`luminanceThreshold > 1.0`) per le insegne al neon, SSR/riflessi planari a risoluzione dimezzata per l'asfalto bagnato e le pozzanghere dinamiche.
- **Ciclo Giorno/Notte & Meteo:**
  - Palette dinamica: Alba rosa/corallo/oro (`05:30–07:30`), Giorno tropicale turchese saturo (`08:00–17:30`), Tramonto magenta/viola (`17:30–19:30`), Notte Vice City blu profondo + neon ciano/magenta (`20:00–05:00`).
  - Meteo: `clear`, `tropical_clouds`, `storm_rain`, `neon_fog`. Durante `storm_rain`: intensità pioggia GPU instanced, incremento progressivo del parametro `roadWetness` (riflessi speculari asfalto e pozzanghere), fulmini direzionali e cambio stato AI pedoni (riparo sotto portici).

### 5.2 Fisica & Veicoli (`src/physics/`)
- Esecuzione isolata nel **Physics Worker** con `@dimforge/rapier3d-compat` a **60 Hz**.
- **Raycast Vehicle Controller:**
  - 4 sospensioni indipendenti (`restLength`, `stiffness`, `damping`, `maxTravel`) con raycast per ruota verso i collider dei chunk.
  - Trasferimento di carico longitudinale/laterale (pitch in frenata/accelerazione, roll in curva).
  - Curva di grip dinamica (Pacejka-like semplificata + attrito ridotto su `roadWetness`), freno a mano per drift controllato, cambio marce automatico a 5/6 rapporti con curva di coppia.
  - Danni visivi e meccanici per zone (`bumper_front`, `bumper_rear`, `hood`, `trunk`, `door_fl`, `door_fr`, `windshield`): deformazione progressiva, perdita fari/cofano oltre soglia d'impatto.
- **Character Controller:**
  - Capsula cinematica/dinamica con query di pendenza, passo scale/marciapiedi, sprint, salto, **mantle/scavalcamento** muretti fino a `1.4 m`, aggancio a **coperture** (`CoverPoint`), **nuoto** automatico quando `waterDepth > 1.1 m` (superficie basata sulle onde Gerstner), e transizione istantanea a **ragdoll multi-body** su impatti ad alta velocità (`Δv > 12 m/s`) o esplosioni, con recupero automatico se vivo.

### 5.3 AI, Traffico, Pedoni & Sistema Wanted (`src/ai/`)
- **Grafo Stradale (`IRoadGraph`):** Nodi e archi direzionali multi-corsia, intersezioni controllate da semafori a fasi (`green`, `yellow`, `red`) e regole di precedenza. Supporta query **A\*** ultra-veloci per navigatore GPS e percorsi polizia.
- **Traffico AI:** Veicoli che seguono corsie, mantengono distanza di sicurezza (IDM semplificato), si fermano ai semafori rossi e passano a stato `panicked` (accelerazione improvvisa o fuga) in presenza di spari o sirene vicine.
- **Crowd Pedoni (FSM / Behavior Trees):** Stati `wandering`, `using_phone`, `conversing`, `seeking_shelter` (con pioggia), `fleeing` (da spari/veicoli fuori controllo), `entering_vehicle`, `ragdolled`.
- **Sistema Wanted (1–5 Stelle):**
  - Rilevamento tramite **coni visivi reali** (linea di vista raycast + distanza/illuminazione) delle pattuglie.
  - Tracking dell'**Ultima Posizione Nota (LKP)** con cerchio di ricerca che decresce quando il giocatore esce dai coni visivi (timer cooldown dinamico).
  - **Escalation Progressiva:**
    - `1★`: Pattuglia locale a piedi/auto, tentativo di arresto/ingaggio leggero.
    - `2★`: Pattuglie multiple con inseguimento attivo.
    - `3★`: Manovre PIT aggressive + unità tattiche.
    - `4★`: Blocchi stradali con strisce chiodate / furgoni sui ponti e arterie principali.
    - `5★`: Elicottero della polizia con faro di ricerca aereo + fuoco di soppressione e coordinamento globale LKP.

### 5.4 Gameplay & Combattimento (`src/gameplay/`)
- **Dual Protagonist Switch (Lucia & Jason):**
  - I due protagonisti esistono simultaneamente nel mondo (quando non controllato, il secondo protagonista resta in AI idle/safehouse).
  - Switch fluido stile AAA: camera zoom-out verticale su 3 step aerei sopra Vice City -> pan orizzontale verso il secondo protagonista -> zoom-in in terza persona, conservando stato inventario, posizione e Wanted locale.
- **Combattimento, Weapon Wheel & Bagagliaio:**
  - Weapon Wheel radiale a 8 slot (`unarmed`, `pistol`, `smg`, `shotgun`, `assault_rifle`, `sniper`, `melee`, `throwable`).
  - Balistica (raycast ad alta velocità / proiettili visibili traccianti), rinculo camera + bloom mirino dinamico, ricarica con animazione/timer, sistema di copertura su muretti/veicoli (`snap_to_cover`, `peek_fire`).
  - **Bagagliaio Veicolo Personale:** Ogni protagonista dispone di un'auto personale il cui bagagliaio funge da armeria mobile (trasferimento bidirezionale armi tra inventario addosso e `trunkStash`).

### 5.5 Audio Spaziale & UI (`src/audio/`, `src/ui/`)
- **Audio 3D:** Listener sincronizzato con camera/player; synth motore procedurale (oscillatori armonici + filtro passa-basso + distorsione leggera legati agli RPM e al carico acceleratore); sirene polizia con `doppler` su velocità relativa; ambiente oceanico/urbano modulato dalla posizione e dall'ingresso negli interni (riverbero/attenuazione porte); **Radio In-Car** con 4 stazioni selezionabili (Vice Synthwave, Leonida Hip-Hop, Ocean Reggaeton, Talk Radio), pronte per tracce `.ogg` in streaming dal server con fallback procedurale Web Audio.
- **UI & HUD:**
  - Minimappa 2D ruotabile con rendering vettoriale strade/oceano/interni, indicatore cono visivo polizia e **percorso GPS dinamico A\*** ricalcolato in tempo reale.
  - Indicatore stelle Wanted lampeggiante (modalità *active pursuit* vs *searching*), barre Vita / Armatura / Stamina, HUD arma/munizioni, Weapon Wheel, Radio Wheel.
  - Menu Pausa con **Mappa Interattiva** (zoom/pan, waypoint cliccabile per GPS) e **Impostazioni Grafiche** (`low`, `medium`, `high`, `ultra`) applicate live al `RenderEngine`.

---

## 6. Infrastruttura & Deploy Oracle Cloud ARM64 (`sidons.xyz`)

Configurazione progettata secondo le regole operative di `sidons-server-guide` e `server-docker-adapter`:

1. **Compatibilità Nativa `linux/arm64` (`docker/Dockerfile`):**
   - Stage 1 (`builder`): `FROM node:22-alpine` -> `npm ci && npm run build`.
   - Stage 2 (`runtime`): `FROM nginx:alpine` -> copia `dist/` in `/usr/share/nginx/html` e `docker/nginx.conf` in `/etc/nginx/conf.d/default.conf`.
   - Nessuna immagine `amd64` o emulazione QEMU.
2. **Configurazione Nginx (`docker/nginx.conf`):**
   - Header obbligatori per abilitare `SharedArrayBuffer` nei Web Worker:
     - `add_header Cross-Origin-Opener-Policy "same-origin" always;`
     - `add_header Cross-Origin-Embedder-Policy "require-corp" always;`
     - `add_header Cross-Origin-Resource-Policy "same-origin" always;`
   - Compressione **Gzip** (e supporto `gzip_static` / moduli Brotli se abilitati) per `.js`, `.wasm`, `.glb`, `.json`, `.ktx2`, `.css`.
   - Cache immutabile su `/assets/*`: `Cache-Control: public, max-age=31536000, immutable` + `Accept-Ranges: bytes` per streaming audio `.ogg` e asset pesanti.
   - Proxy `/api/` (opzionale Fase 4) verso `http://gta6-api:3000` su rete privata.
3. **Stack Docker Compose (`docker/docker-compose.yml`):**
   - `container_name: gta6-web`, `restart: unless-stopped`, `build: ..` (con `dockerfile: docker/Dockerfile`).
   - **Nessuna sezione `ports:` esposta sull'host:** Caddy raggiunge il container su `gta6-web:80` via rete esterna `proxy-net` (`external: true`).
   - **Sfruttamento Storage 150 GB VM senza path relativi in Portainer:** bind mount assoluto opzionale `/opt/gta6/assets:/usr/share/nginx/html/assets:ro` (o volume nominato `gta6_assets`) per caricare GB di modelli `.glb` / `.ktx2` / `.ogg` senza ricostruire l'immagine Docker.
   - Eventuale backend salvataggi (`gta6-api`) + DB dedicato isolati esclusivamente sulla rete privata `gta6-internal` (mai collegati a `proxy-net`).
4. **Esposizione su `sidons.xyz`:**
   - Record DNS `A` su GoDaddy (es. `vice.sidons.xyz` -> `152.67.70.217`, TTL `600`).
   - Blocco in `/opt/core/Caddyfile`:
     ```caddyfile
     vice.sidons.xyz {
         reverse_proxy gta6-web:80
     }
     ```
   - Reload a caldo via `caddy fmt --overwrite` + `caddy reload` e deploy GitOps tramite Portainer Webhook.

---

## 7. Roadmap a Milestone Incrementali

| Milestone | Obiettivo Principale | Criteri di Verifica (Exit Criteria) |
| :--- | :--- | :--- |
| **M1 — Vertical Slice Fondamentale** | Core Engine WebGPU/WebGL2 + ECS/SAB + Rapier3D Worker + Raycast Vehicle + Character Controller + Ocean Beach & Vice Strip procedurale + Oceano Gerstner + Ciclo Giorno/Notte/Meteo | Boot senza errori a 60 FPS; guida fluida con sospensioni e drift su Vice Strip; camminata/sprint/nuoto funzionanti; `crossOriginIsolated === true` verificato |
| **M2 — Città Viva & Polizia** | RoadGraph + Traffico AI + Semafori + Crowd Pedoni FSM/BT + Sistema Wanted 1–5★ (coni visivi, LKP, pattuglie, blocchi, elicottero) | Traffico rispetta semafori e reagisce a spari; pedoni cercano riparo con pioggia; escalation completa 1★ -> 5★ testabile |
| **M3 — Combattimento, Protagonisti, Interni & Audio/UI** | Dual Protagonist Switch aereo + Weapon Wheel + Balistica/Copertura + Bagagliaio + 2 Interni Seamless + Audio 3D/RPM/Doppler/Radio + HUD/Minimappa A* GPS/Settings | Switch Lucia<->Jason con camera aerea; ingresso/uscita Safehouse e Club senza loading screen; GPS A* dinamico su minimappa; radio e audio motore attivi |
| **M4 — Ottimizzazione AAA, Asset Pipeline & Deploy ARM64** | Profiling `<16.6 ms`, `<200` draw calls, `<1.5 GB` RAM/VRAM + `AssetRegistry` GLB/KTX2/OGG + `IndexedDB` + Docker ARM64 + Nginx COOP/COEP + Soak Test memory leak | Build ARM64 attiva su `sidons.xyz` via Caddy/`proxy-net`; test automatizzati (`vitest`) verdi; 0 leak in soak test 5 minuti |
