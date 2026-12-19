// Stato condiviso del gioco: un solo oggetto, riempito dai moduli all'avvio.
export const G = {
  scene: null,
  camera: null,
  renderer: null,
  time: 0, // secondi di gioco trascorsi (reali, scalati)
  clock: 10 * 3600, // ora del giorno in secondi
  timeSpeed: 30, // 1 s reale = 30 s di gioco (giornata = 48 minuti)
  night: 0, // 0 giorno … 1 notte piena
  state: 'title', // title | play | pause | map | phone | shop | dead
  player: null, // personaggio controllato
  chars: [], // i due protagonisti
  vehicles: [],
  humans: [],
  money: 0,
  wanted: 0,
  settings: { quality: 1, sens: 1, volume: 0.8, music: 0.6, voices: true, invertY: false },
  quality: { shadows: 2048, pixelRatio: 1, peds: 36, cars: 28, trees: 1, viewDist: 2200 },
  flags: {}, // progressi di storia
  stats: { kills: 0, robberies: 0, cars: 0, distance: 0 },
};
