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
  { Key: "FTP", Metric: "power", Expression: "250", Notes: "Potenza di soglia in watt: personalizzala" },
  { Key: "Power_Z1", Metric: "power", Expression: "0-140W", Notes: "Recupero (fino al 55% FTP)" },
  { Key: "Power_Z2", Metric: "power", Expression: "141-190W", Notes: "Fondo (56-75% FTP)" },
  { Key: "Power_Z3", Metric: "power", Expression: "191-225W", Notes: "Medio / sweet spot (76-90% FTP)" },
  { Key: "Power_Z4", Metric: "power", Expression: "226-262W", Notes: "Soglia (91-105% FTP)" },
  { Key: "Power_Z5", Metric: "power", Expression: "263-300W", Notes: "VO2max (106-120% FTP)" },
  { Key: "Cadence_Easy", Metric: "cadence", Expression: "75-85rpm", Notes: "Cadenza facile" },
  { Key: "Cadence_Sprint", Metric: "cadence", Expression: "100-110rpm", Notes: "Cadenza alta / agilità" },
  { Key: "Swim_Z1", Metric: "swim_pace", Expression: "2:30", Notes: "Recupero (min:sec ogni 100 m)" },
  { Key: "Swim_Z2", Metric: "swim_pace", Expression: "2:10", Notes: "Fondo" },
  { Key: "Swim_Z3", Metric: "swim_pace", Expression: "1:55", Notes: "Medio" },
  { Key: "Swim_Z4", Metric: "swim_pace", Expression: "1:45", Notes: "Soglia" },
  { Key: "Swim_Z5", Metric: "swim_pace", Expression: "1:35", Notes: "Sprint" },
  { Key: "swim_tolerance", Metric: "swim_pace", Expression: "5", Notes: "± secondi attorno ai ritmi singoli" },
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
