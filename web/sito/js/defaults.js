// Parametri e piano di partenza (gli stessi dell'Excel di esempio dell'app desktop).

export const DEFAULT_PARAMS = [
  { Key: "Z1", Metric: "pace", Expression: "6:30", Notes: "Zona 1: recupero attivo" },
  { Key: "Z2", Metric: "pace", Expression: "6:00", Notes: "Zona 2: fondo lento" },
  { Key: "Z3", Metric: "pace", Expression: "5:30", Notes: "Zona 3: medio / ritmo gara" },
  { Key: "Z4", Metric: "pace", Expression: "5:00", Notes: "Zona 4: soglia" },
  { Key: "Z5", Metric: "pace", Expression: "4:30", Notes: "Zona 5: VO2max / ripetute" },
  { Key: "easy_range", Metric: "pace", Expression: "6:00-6:30", Notes: "Range fisso (la tolleranza non si applica)" },
  { Key: "threshold", Metric: "pace", Expression: "5:10", Notes: "Ritmo soglia" },
  { Key: "pace_tolerance", Metric: "pace", Expression: "5", Notes: "± secondi attorno ai ritmi singoli (5:00 → 4:55-5:05)" },
  { Key: "HR_max", Metric: "hr", Expression: "185", Notes: "Frequenza cardiaca massima: personalizzala" },
  { Key: "HR_Z1", Metric: "hr", Expression: "60-70%", Notes: "% di HR_max" },
  { Key: "HR_Z2", Metric: "hr", Expression: "70-80%", Notes: "% di HR_max" },
  { Key: "HR_Z3", Metric: "hr", Expression: "80-85%", Notes: "% di HR_max" },
  { Key: "HR_Z4", Metric: "hr", Expression: "85-90%", Notes: "% di HR_max" },
  { Key: "HR_Z5", Metric: "hr", Expression: "90-100%", Notes: "% di HR_max" },
  { Key: "hr_tolerance", Metric: "hr", Expression: "5", Notes: "± bpm attorno ai valori singoli" },
];

export const NEW_WORKOUT_STEPS = "warmup: 10min @ Z2\ninterval: 30min @ Z2\ncooldown: 5min @ Z1";

export const SPORTS = [
  { key: "running", label: "Corsa" },
  { key: "cycling", label: "Bici" },
  { key: "swimming", label: "Nuoto" },
];

export const SNIPPETS = [
  { label: "Riscaldamento", text: "warmup: 10min @ Z2" },
  { label: "Corsa a tempo", text: "interval: 20min @ Z3" },
  { label: "Corsa a distanza", text: "interval: 5km @ 5:30" },
  { label: "Ripetute", text: "repeat 5:\n  interval: 1000m @ Z4\n  recovery: 2min @ Z1" },
  { label: "Allunghi", text: "repeat 4:\n  interval: 20sec @ Z5\n  recovery: 1min @ open" },
  { label: "Recupero", text: "recovery: 2min @ Z1" },
  { label: "Riposo fermo", text: "rest: 90sec" },
  { label: "Defaticamento", text: "cooldown: 5min @ Z1" },
  { label: "Fino al LAP", text: "warmup: lap-button @ Z2" },
];
