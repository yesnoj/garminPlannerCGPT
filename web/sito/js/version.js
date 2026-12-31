/*
 * Versione del sito. A ogni modifica pubblicata si aumenta VERSION e si aggiunge una riga in CHANGES
 * (la prima riga è sempre la versione attuale: lo controlla web/test/version.test.mjs).
 *   2.3.0 -> 2.3.1 correzioni     2.3.0 -> 2.4.0 novità
 * Accanto al numero il sito mostra anche data e ora della pubblicazione su Cloudflare (/api/version).
 */
export const VERSION = "2.18.1";

export const CHANGES = [
  { version: "2.18.1", date: "2026-12-31", notes: [
    "Attività fatta: niente più spazi vuoti. Confronto e grafici a sinistra, giri e mappa a destra, e le due colonne finiscono alla stessa altezza.",
  ] },
  { version: "2.18.0", date: "2026-12-31", notes: [
    "Attività fatta: sul computer si apre come una pagina a tutto schermo («Torna» o indietro del browser per chiuderla), con grafici e mappa più grandi e il confronto accanto ai giri.",
    "Grafici: tolta la riga di istruzioni; come ingrandire un tratto è scritto nella Guida.",
  ] },
  { version: "2.17.0", date: "2026-12-31", notes: [
    "Grafici: la linea si colora secondo l'obiettivo. Verde: dentro; arancione: più veloce o sopra; rosso: più lento o sotto. Passandoci sopra si legge di quanto.",
    "Grafici: nuova vista «Per step», con la tua media di ogni step dell'allenamento.",
  ] },
  { version: "2.16.1", date: "2026-12-31", notes: [
    "Grafici: accendere o spegnere gli obiettivi non sposta più la linea, la scala resta la stessa.",
  ] },
  { version: "2.16.0", date: "2026-12-31", notes: [
    "Grafici: l'obiettivo di ogni step dell'allenamento si vede come una fascia verde (passo, frequenza cardiaca, cadenza, potenza). La casella «Obiettivi» la mostra o la nasconde.",
    "Confronto con l'allenamento: in bici ora si controllano anche gli obiettivi di potenza e di cadenza.",
  ] },
  { version: "2.15.0", date: "2026-12-31", notes: [
    "Grafici: il menu «Istantaneo / Al chilometro» ora c'è su tutti i parametri, non solo sul passo. Ognuno ricorda la sua scelta.",
    "Grafici: la durata si legge su tutte le pause; quelle vicine vanno su due righe.",
  ] },
  { version: "2.14.0", date: "2026-12-31", notes: [
    "Grafici: le pause del cronometro sono segnate con una linea tratteggiata e la loro durata.",
    "Passo: un menu permette di vederlo istantaneo o medio al chilometro (in bici ogni 5 km, a nuoto ogni 100 m). La scelta resta memorizzata.",
    "Passo: quando sei fermo la linea scende sul fondo e si legge «fermo», invece di interrompersi. Un buco ora vuol dire che il dato manca davvero.",
  ] },
  { version: "2.13.1", date: "2026-12-31", notes: ["Grafici: accanto a ogni parametro ora c'è la media, e sotto il valore più basso e più alto («da… a…»). Le soste non contano più: niente «0 passi/min»."] },
  { version: "2.13.0", date: "2026-12-29", notes: [
    "Sicurezza dei link condivisi: nei dati del report non ci sono più le coordinate esatte di partenza e arrivo (sono state tolte anche dai link già creati).",
    "Libreria che legge gli Excel aggiornata a una versione senza difetti di sicurezza noti.",
    "Chi rifiuta un invito non mostra più nome ed email all'allenatore; se l'allenatore elimina un piano inviato, sparisce dai piani ricevuti dell'allievo.",
    "Server più robusto: limite al numero di richieste, limiti di dimensione chiari, errori sempre leggibili, protezioni aggiuntive del browser.",
  ] },
  { version: "2.12.0", date: "2026-12-29", notes: [
    "Allenatori: «Invia il piano» lo manda all'allievo direttamente dal sito. L'Excel resta, come sempre.",
    "Allievi: il piano dell'allenatore compare in alto appena entri; lo apri e con «Carica su Garmin» finisce nel tuo calendario.",
    "Se l'allenatore rimanda il piano arrivano solo le differenze: gli allenamenti si aggiornano senza doppioni, quelli tolti si eliminano, quelli aggiunti da te restano.",
    "Nella scheda «Allievi» si vede se il piano è stato aperto e quali allenamenti sono su Garmin.",
  ] },
  { version: "2.11.0", date: "2026-12-29", notes: ["Nuova icona: un quadrante diviso negli step dell'allenamento, nel sito, nella scheda del browser, nell'anteprima dei link condivisi e nell'estensione (1.3.1, cambia solo l'icona)."] },
  { version: "2.10.1", date: "2026-12-29", notes: ["Barra in alto: tutto allineato sulla stessa linea e stato del salvataggio più corto (nuvoletta e «Salvato»). L'ora la vedi passandoci sopra; con un clic si apre «I miei piani»."] },
  { version: "2.10.0", date: "2026-12-29", notes: [
    "Allievi: serve il loro consenso. Premi «Invita», mandi il link e l'allievo accetta o rifiuta con il suo account; finché non accetta non vedi i suoi allenamenti.",
    "L'allievo può revocare quando vuole da «Chi mi segue» nel menu dell'account, o dal link dell'invito. Anche l'allenatore può ritirare l'invito o smettere di seguire.",
    "Pagina «Privacy e dati» aggiornata con inviti e report condivisi.",
  ] },
  { version: "2.9.0", date: "2026-12-29", notes: [
    "Nuova scheda «Allievi» per chi prepara i piani: una scheda per atleta con la settimana giorno per giorno, gli allenamenti fatti nelle ultime 4 settimane, i km, l'ultima attività e le cose da guardare.",
    "Clic su un atleta: previsto e fatto settimana per settimana, quanti step ha centrato e il dettaglio di ogni attività confrontata con il tuo piano.",
    "Dati dell'atleta: si sceglie chi è su Garmin tra le persone con cui sei collegato. Serve l'estensione 1.3.",
    "Le attività degli atleti si leggono dal tuo Garmin Connect (quelle visibili ai follower): il sito non le salva.",
    "Sul telefono il confronto con l'allenamento mostra di nuovo la colonna «Esito».",
  ] },
  { version: "2.8.0", date: "2026-12-29", notes: ["Link condivisi: incollandoli su WhatsApp, Telegram o in una mail l'anteprima mostra il nome dell'allenamento, il giorno, la distanza, il tempo e il passo, con il logo del sito."] },
  { version: "2.7.4", date: "2026-12-29", notes: ["Confronto con l'allenamento: quello che fai dopo la fine dell'allenamento (l'orologio fa un giro per km) è una sola riga «Oltre il piano», con distanza, tempo e passo totali."] },
  { version: "2.7.3", date: "2026-12-29", notes: ["Finestra «Link pronto»: solo «Copia il link» e «Chiudi»."] },
  { version: "2.7.2", date: "2026-12-29", notes: [
    "«Condividi» crea subito il link con tutto il report, senza la finestra di scelta: chi lo apre sceglie quali grafici guardare.",
    "Finestra «Link pronto»: il link sta in un campo che non esce più dalla finestra, con il pulsante «Copia».",
  ] },
  { version: "2.7.1", date: "2026-12-29", notes: ["Dettaglio di attività e allenamenti: i pulsanti (Condividi, Apri su Garmin Connect, Aggiorna, Apri nel piano…) sono in alto accanto a «Chiudi», sempre visibili."] },
  { version: "2.7.0", date: "2026-12-29", notes: [
    "Condividi un'attività: dal dettaglio crei un link al report (riepilogo, confronto col piano, giri, grafici, mappa) che chiunque può aprire senza account né Garmin.",
    "Scegli cosa includere e quali parametri dei grafici; chi apre il link sceglie quali grafici vedere tra quelli inclusi.",
    "La mappa condivisa non mostra i primi e gli ultimi 300 m; puoi anche toglierla o togliere la località.",
    "«I miei link condivisi» nel menu dell'account: vedi le visite e disattivi un link quando vuoi.",
    "Grafici: sul telefono le etichette del tempo non si sovrappongono più.",
  ] },
  { version: "2.6.1", date: "2026-12-29", notes: ["Guida: i titoli di tutti i passi stanno fuori dai riquadri, allineati allo stesso modo."] },
  { version: "2.6.0", date: "2026-12-29", notes: [
    "Calendario: per ogni allenamento previsto si vede se è stato fatto (✓ verde con l'allenamento sull'orologio, ✓ arancione se lo stesso giorno c'è un'attività dello stesso sport, ✗ se non risulta fatto).",
    "Riquadro «Fatto a …» con quanti allenamenti del mese hai fatto su quelli previsti.",
  ] },
  { version: "2.5.0", date: "2026-12-29", notes: [
    "Guida a passi numerati con indice: modello o piano nuovo, step, zone e Parametri, collegare Garmin, caricare e aggiornare, piani per gli atleti.",
    "Nuova sezione della Guida su caricare, aggiornare e controllare gli allenamenti.",
  ] },
  { version: "2.4.4", date: "2026-12-29", notes: [
    "Parametri: colonne allineate tra corsa, bici, nuoto e frequenza cardiaca (stessa colonna «Tipo» in tutte).",
    "Il pulsante per i parametri standard mancanti dice quali aggiunge (es. «Aggiungi i mancanti: easy_range, threshold»).",
  ] },
  { version: "2.4.3", date: "2026-12-29", notes: [
    "Confronto con l'allenamento: il passo conta in secondi interi (5:25,4 è 5:25), senza altre tolleranze.",
    "Tolto «più tranquillo»: anche recuperi, riscaldamento e defaticamento dicono «più lento/più veloce di …».",
  ] },
  { version: "2.4.2", date: "2026-12-29", notes: [
    "Confronto con l'allenamento: un passo che si legge uguale al limite (es. 5:25 con obiettivo 5:20-5:25) ora risulta «nel ritmo».",
    "Riscaldamento, recupero e defaticamento più lenti del previsto: «✓ più tranquillo», contano come centrati.",
    "Quando sei fuori obiettivo dice di quanto (es. «più lento di 3 s/km»); i giri dopo la fine dell'allenamento sono «oltre il piano».",
  ] },
  { version: "2.4.1", date: "2026-12-28", notes: [
    "Allenamenti già su Garmin modificati dopo aver riaperto l'Excel: ora risultano «da aggiornare» (l'Excel ricorda cosa è stato caricato, colonna GarminHash).",
    "Se il sito non sa se la versione su Garmin è aggiornata (Excel vecchi o caricati da un altro computer), offre «Ricarica su Garmin».",
  ] },
  { version: "2.4.0", date: "2026-12-28", notes: [
    "Numero di versione accanto al titolo, con l'elenco delle novità.",
    "Suggerimenti: pulsante «Mostra suggerimenti»; su Mac ⌥ Spazio o ⌃ Spazio; funzionano anche su una riga vuota.",
    "Tasti spiegati in base a Mac, Windows o telefono.",
    "Telefono: finestre e menu sempre interi, pagina senza scorrimento laterale.",
  ] },
  { version: "2.3.0", date: "2026-12-28", notes: [
    "Piani per un atleta: si creano e si esportano, ma non si caricano sul proprio Garmin.",
    "Domanda «Sei tu?» quando si apre l'Excel di un atleta.",
    "«Esporta Excel» con nome dell'atleta, obiettivo e data-ora nel nome del file.",
    "Controllo dell'email dell'atleta, con suggerimento sugli errori di battitura.",
  ] },
  { version: "2.2.0", date: "2026-12-28", notes: [
    "Nuovo piano con i dati dell'atleta (foglio «Atleta» nell'Excel), zone da FTP e ritmo soglia.",
    "Finestre del sito al posto di quelle di Chrome.",
    "Controllo del piano: errori e avvisi dell'Excel cliccabili, con «Correggi».",
  ] },
  { version: "2.1.0", date: "2026-12-28", notes: [
    "Accesso con Google e «I miei piani» online con le versioni precedenti.",
    "Zone predefinite per bici, nuoto e frequenza cardiaca; «Carica Excel dal computer».",
    "Stato di Garmin nel cerchio dell'account; tasto destro sugli allenamenti del Calendario.",
  ] },
  { version: "2.0.0", date: "2026-12-28", notes: [
    "Scrivi l'allenamento: pannello con tutto quello che si può inserire e suggerimenti mentre si scrive.",
    "Elenco step: selezione multipla, blocchi delle ripetizioni sul grafico, menu del tasto destro, Annulla/Ripeti.",
  ] },
];
