/* =====================================================================
   I motori di calcolo di Orbita, in JavaScript.

   PERCHE' ESISTE QUESTO FILE
   --------------------------
   Netlify sa eseguire solo JavaScript quando un visitatore apre una
   pagina: Python gira al massimo durante il build. Gli strumenti
   gratuiti, pero', sono calcoli puri — non hanno bisogno di database
   ne' di login — quindi possono girare direttamente nel browser di chi
   li usa. Risultato: funzionano subito, senza server, senza attese, e
   senza che un dato esca dal computer di chi scrive.

   ATTENZIONE: QUESTO FILE E' IL GEMELLO DEL PYTHON
   ------------------------------------------------
   Ogni funzione qui dentro ha una sorella identica in Python, dentro le
   app Flask. Due copie della stessa regola sono un rischio: si cambia
   una e si dimentica l'altra, e per mesi il sito gratuito dice una cosa
   e il prodotto a pagamento un'altra.

   La guardia contro questo rischio e' `test_parita.py`: prende centinaia
   di combinazioni di valori, le passa dentro ENTRAMBE le versioni e
   pretende lo stesso risultato. Se tocchi una regola qui e non la tocchi
   la', quel test diventa rosso. NON modificare questo file senza
   rilanciarlo.
   ===================================================================== */

"use strict";

/* --------------------------------------------------------------------
   Tabelle condivise — gemelle di vat-autopilot/app.py
   -------------------------------------------------------------------- */

const EU_VAT_RATES = {
  AT: 20, BE: 21, BG: 20, HR: 25, CY: 19, CZ: 21, DK: 25,
  EE: 24, FI: 25.5, FR: 20, DE: 19, GR: 24, HU: 27, IE: 23,
  IT: 22, LV: 21, LT: 21, LU: 17, MT: 18, NL: 21, PL: 23,
  PT: 23, RO: 21, SK: 23, SI: 22, ES: 21, SE: 25,
};

const EU_NAMES = {
  AT: "Austria", BE: "Belgio", BG: "Bulgaria", HR: "Croazia", CY: "Cipro",
  CZ: "Rep. Ceca", DK: "Danimarca", EE: "Estonia", FI: "Finlandia",
  FR: "Francia", DE: "Germania", GR: "Grecia", HU: "Ungheria", IE: "Irlanda",
  IT: "Italia", LV: "Lettonia", LT: "Lituania", LU: "Lussemburgo", MT: "Malta",
  NL: "Paesi Bassi", PL: "Polonia", PT: "Portogallo", RO: "Romania",
  SK: "Slovacchia", SI: "Slovenia", ES: "Spagna", SE: "Svezia",
};

const OSS_THRESHOLD = 10000.0;

/* --------------------------------------------------------------------
   Arrotondamenti: il punto piu' facile da sbagliare
   --------------------------------------------------------------------
   Python arrotonda "a meta' pari" (round(0.5) fa 0, round(1.5) fa 2),
   JavaScript arrotonda sempre verso l'alto (Math.round(0.5) fa 1).
   Su un totale IVA questo vuol dire un centesimo di differenza che
   compare a caso, e nessuno capisce perche'. Quindi la regola di Python
   va riprodotta a mano.

   PERO' ATTENZIONE, e qui ci sono cascato: la tentazione e' "pulire" il
   numero prima di arrotondare, perche' 152500/8/5 in binario fa
   3812.5000000000005 invece di 3812.5 e sembra sporcizia da togliere.
   Non va fatto. Python arrotonda il numero COM'E', con la sua coda
   binaria: quel .0000000005 lo spinge sopra la meta' e il risultato
   diventa 3813, non 3812. Pulendolo prima si ottiene un numero piu'
   "bello" e DIVERSO da quello del prodotto a pagamento.

   Quindi: si guarda la rappresentazione decimale vera del numero e si
   decide il pareggio solo quando dopo il 5 non c'e' davvero piu' niente.
   -------------------------------------------------------------------- */

function roundHalfEven(x, decimals) {
  if (!isFinite(x)) return x;
  const negativo = x < 0;
  const ax = Math.abs(x);

  // abbastanza cifre per vedere se un pareggio e' un pareggio davvero
  const s = ax.toFixed(Math.min(100, decimals + 18));
  const punto = s.indexOf(".");
  const parteIntera = s.slice(0, punto);
  const parteDec = s.slice(punto + 1);
  const tenute = parteDec.slice(0, decimals);
  const scartate = parteDec.slice(decimals);

  const cifre = parteIntera + tenute;
  const prima = scartate[0];
  let suSu;
  if (prima > "5") suSu = true;
  else if (prima < "5") suSu = false;
  else if (/[1-9]/.test(scartate.slice(1))) suSu = true;   // 5 seguito da altro
  else {
    const ultima = cifre.charCodeAt(cifre.length - 1) - 48;
    suSu = (ultima % 2 === 1);                             // pareggio -> al pari
  }

  let n = BigInt(cifre || "0");
  if (suSu) n += 1n;
  const out = Number(n) / Math.pow(10, decimals);
  return negativo ? -out : out;
}

function round2(x) { return roundHalfEven(x, 2); }
function round1(x) { return roundHalfEven(x, 1); }
function round0(x) { return roundHalfEven(x, 0); }

/* numeri scritti da un italiano: "1.500,50" e "1500.50" devono valere uguale.

   Il caso insidioso e' "30.000": senza virgola, il punto puo' essere delle
   migliaia o dei decimali. Se dopo ogni punto ci sono ESATTAMENTE tre cifre
   sono migliaia: prima diventava 30, e la tariffa oraria usciva 0,05 euro.
   "0.500" invece resta mezzo: nessuno scrive le migliaia partendo da zero.

   Gemella di saas_core.py: numero_italiano */
const MIGLIAIA = /^[+-]?[1-9]\d{0,2}(\.\d{3})+$/;

function numero(v, perDefault) {
  if (v === null || v === undefined || v === "") return perDefault;
  if (typeof v === "number") return isNaN(v) ? perDefault : v;   // gia' un numero: niente da interpretare
  let s = String(v).trim().replace(/\s|€/g, "");
  if (s.includes(",") && s.includes(".")) s = s.replace(/\./g, "").replace(",", ".");
  else if (s.includes(",")) s = s.replace(",", ".");
  else if (MIGLIAIA.test(s)) s = s.replace(/\./g, "");
  const n = parseFloat(s);
  return isNaN(n) ? perDefault : n;
}

/* 20 -> "20", 25.5 -> "25,5"  (come il %g di Python, con la virgola italiana) */
function aliquota(r) {
  const s = (Math.round(r * 100) / 100).toString();
  return s.replace(".", ",");
}

/* =====================================================================
   1. SCOPE CREEP — gemella di scopeguard-micro/app.py: stima_scope_creep
   ===================================================================== */

function stimaScopeCreep(clienti, oreExtraMese, tariffa) {
  const oreMese = clienti * oreExtraMese;
  const mensile = oreMese * tariffa;
  return {
    ore_mese: round1(oreMese),
    ore_anno: round1(oreMese * 12),
    mensile: round2(mensile),
    annuo: round2(mensile * 12),
    giornate_anno: round1(oreMese * 12 / 8),
  };
}

/* =====================================================================
   2. TARIFFA ORARIA — gemella di proposalpilot/app.py: tariffa_oraria
   ===================================================================== */

function calcolaTariffa(input) {
  const netto = Math.max(0, numero(input.netto, 30000));
  const costi = Math.max(0, numero(input.costi, 6000));
  const tasse = Math.min(90, Math.max(0, numero(input.tasse, 35)));
  const giorni = Math.max(1, numero(input.giorni, 220));
  const oreGiorno = Math.max(0.5, numero(input.ore, 5));

  // dal netto che vuoi in tasca si risale al lordo da fatturare
  const lordoNecessario = netto / (1 - tasse / 100);
  const fatturatoNecessario = lordoNecessario + costi;
  const oreFatturabili = giorni * oreGiorno;
  const tariffa = fatturatoNecessario / oreFatturabili;

  return {
    tariffa: round2(tariffa),
    tariffa_arrotondata: Math.trunc(round0(tariffa / 5.0) * 5),
    fatturato: round2(fatturatoNecessario),
    lordo: round2(lordoNecessario),
    ore_fatturabili: Math.trunc(oreFatturabili),
    ore_lavorate: Math.trunc(giorni * 8),
    quota_fatturabile: round0(oreFatturabili / (giorni * 8) * 100),
    giornata: round2(tariffa * oreGiorno),
    costi: costi, tasse: tasse, netto: netto,
  };
}

/* =====================================================================
   3. PARTITA IVA e IBAN — gemelle di payrisk-dm/app.py
   ===================================================================== */

function checkPartitaIva(vat) {
  const raw = String(vat || "").toUpperCase().replace(/IT/g, "").replace(/[^0-9]/g, "");
  if (!raw) return { valid: null, msg: "Non fornita" };
  if (raw.length !== 11) {
    return { valid: false, msg: `Lunghezza errata (${raw.length} cifre invece di 11)` };
  }
  let total = 0;
  for (let i = 0; i < 10; i++) {
    let d = parseInt(raw[i], 10);
    if (i % 2 === 1) {            // posizioni pari contando da 1
      d *= 2;
      if (d > 9) d -= 9;
    }
    total += d;
  }
  const check = (10 - total % 10) % 10;
  if (check === parseInt(raw[10], 10)) return { valid: true, msg: "Checksum valido" };
  return { valid: false, msg: "Checksum NON valido: la partita IVA non esiste" };
}

const IBAN_LENGTHS = { IT: 27, DE: 22, FR: 27, ES: 24, NL: 18, GB: 22, CH: 21, AT: 20, BE: 16 };

function checkIban(iban) {
  const s = String(iban || "").replace(/\s/g, "").toUpperCase();
  if (!s) return { valid: null, msg: "Non fornito" };
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(s)) return { valid: false, msg: "Formato non valido" };
  const expected = IBAN_LENGTHS[s.slice(0, 2)];
  if (expected && s.length !== expected) {
    return { valid: false, msg: `Lunghezza errata per ${s.slice(0, 2)} (${s.length} invece di ${expected})` };
  }
  const rearranged = s.slice(4) + s.slice(0, 4);
  // mod 97 a pezzi: il numero intero sarebbe troppo grande per un Number
  let resto = 0;
  for (const c of rearranged) {
    const v = parseInt(c, 36);                 // '0'->0 ... 'A'->10 ... 'Z'->35
    resto = (resto * (v > 9 ? 100 : 10) + v) % 97;
  }
  if (resto === 1) return { valid: true, msg: "IBAN formalmente valido" };
  return { valid: false, msg: "Checksum IBAN non valido" };
}

/* =====================================================================
   4. IVA ESTERO — gemella di vat-autopilot/app.py: decide_vat
   ===================================================================== */

function decideVat(o) {
  const sellerCountry = String(o.seller_country || "IT").toUpperCase();
  const clientCountry = String(o.client_country || "").toUpperCase();
  const sameCountry = sellerCountry === clientCountry;
  const clientInEu = Object.prototype.hasOwnProperty.call(EU_VAT_RATES, clientCountry);
  const isB2b = o.client_type === "B2B";
  const isDigital = o.service_type === "digitale";
  const amount = numero(o.amount, 0);
  const ossYtd = numero(o.oss_ytd, 0);
  const domesticRate = EU_VAT_RATES[sellerCountry] !== undefined ? EU_VAT_RATES[sellerCountry] : 22;

  // --- forfettario: mai IVA in rivalsa sulle vendite ---
  if (o.seller_regime === "forfettario") {
    if (isB2b && clientInEu && !sameCountry) {
      return {
        regime: "Non soggetta — inversione contabile",
        rate: 0, vat: 0.0, counts_oss: false,
        norma: "Art. 7-ter DPR 633/72 — regime forfettario L. 190/2014",
        dicitura: "Operazione non soggetta ad IVA ai sensi dell'art. 7-ter del DPR 633/72. " +
                  "Inversione contabile — reverse charge. " +
                  "Operazione effettuata da soggetto in regime forfettario ex L. 190/2014, " +
                  "art. 1 commi 54-89.",
        note: ["Devi presentare il modello INTRASTAT servizi.",
               "Verifica la partita IVA del cliente su VIES prima di emettere."],
      };
    }
    return {
      regime: "Regime forfettario — fuori campo IVA",
      rate: 0, vat: 0.0, counts_oss: false,
      norma: "L. 190/2014 art. 1 commi 54-89",
      dicitura: "Operazione effettuata ai sensi dell'art. 1, commi 54-89, della L. 190/2014 " +
                "— regime forfettario. Operazione non soggetta a ritenuta d'acconto " +
                "ai sensi dell'art. 1, comma 67, L. 190/2014.",
      note: ["Ricorda l'imposta di bollo da €2,00 per importi superiori a €77,47."],
    };
  }

  // --- regime ordinario ---
  if (sameCountry) {
    return {
      regime: "IVA nazionale",
      rate: domesticRate, vat: round2(amount * domesticRate / 100), counts_oss: false,
      norma: "Art. 7-ter DPR 633/72 (operazione territorialmente rilevante)",
      dicitura: `Operazione imponibile IVA ${aliquota(domesticRate)}%.`,
      note: [],
    };
  }

  if (isB2b && clientInEu) {
    return {
      regime: "Reverse charge (inversione contabile)",
      rate: 0, vat: 0.0, counts_oss: false,
      norma: "Art. 7-ter DPR 633/72 · Art. 44 Direttiva 2006/112/CE",
      dicitura: "Operazione non soggetta ad IVA ai sensi dell'art. 7-ter del DPR 633/72. " +
                "Inversione contabile — reverse charge, art. 196 Direttiva 2006/112/CE.",
      note: ["OBBLIGATORIO: verifica la partita IVA del cliente sul sistema VIES. " +
             "Se non e' valida, devi applicare l'IVA nazionale.",
             "Presenta il modello INTRASTAT servizi resi."],
    };
  }

  if (isB2b && !clientInEu) {
    return {
      regime: "Fuori campo IVA (extra-UE)",
      rate: 0, vat: 0.0, counts_oss: false,
      norma: "Art. 7-ter DPR 633/72",
      dicitura: "Operazione non soggetta ad IVA ai sensi dell'art. 7-ter del DPR 633/72 " +
                "— prestazione resa a soggetto passivo stabilito fuori dall'Unione Europea.",
      note: ["Conserva prova che il cliente e' un soggetto passivo " +
             "(certificato di registrazione, tax ID, contratto)."],
    };
  }

  // --- B2C ---
  if (!isB2b && clientInEu && isDigital) {
    const clientRate = EU_VAT_RATES[clientCountry];
    const nomePaese = EU_NAMES[clientCountry] || clientCountry;
    const over = (ossYtd + amount) > OSS_THRESHOLD;
    if (over) {
      return {
        regime: `OSS — IVA del paese del cliente (${nomePaese})`,
        rate: clientRate, vat: round2(amount * clientRate / 100), counts_oss: true,
        norma: "Art. 58 Direttiva 2006/112/CE · Regime OSS (D.Lgs. 83/2021)",
        dicitura: `Operazione soggetta ad IVA ${aliquota(clientRate)}% nel Paese del committente ` +
                  `(${nomePaese}) — regime OSS.`,
        note: [`Hai superato la soglia di €${sogliaTesto()} di vendite B2C UE: ` +
               "l'IVA va versata con dichiarazione OSS trimestrale.",
               "Se non sei ancora registrato all'OSS, devi farlo subito."],
      };
    }
    return {
      regime: "IVA nazionale (sotto soglia OSS)",
      rate: domesticRate, vat: round2(amount * domesticRate / 100), counts_oss: true,
      norma: "Art. 59-quater Direttiva 2006/112/CE — soglia €10.000",
      dicitura: `Operazione imponibile IVA ${aliquota(domesticRate)}%.`,
      note: [`Sei sotto la soglia OSS di €${sogliaTesto()}: puoi applicare l'IVA italiana.`,
             "Superata la soglia dovrai passare all'IVA del paese del cliente."],
    };
  }

  if (!isB2b && clientInEu && !isDigital) {
    return {
      regime: "IVA nazionale",
      rate: domesticRate, vat: round2(amount * domesticRate / 100), counts_oss: false,
      norma: "Art. 7-ter comma 1 lett. b) DPR 633/72",
      dicitura: `Operazione imponibile IVA ${aliquota(domesticRate)}%.`,
      note: ["Per i servizi generici resi a privati UE l'IVA e' quella del prestatore."],
    };
  }

  // B2C extra-UE
  if (isDigital) {
    return {
      regime: "Non soggetta (B2C extra-UE, servizi digitali)",
      rate: 0, vat: 0.0, counts_oss: false,
      norma: "Art. 7-septies DPR 633/72",
      dicitura: "Operazione non soggetta ad IVA ai sensi dell'art. 7-septies del DPR 633/72.",
      note: ["Attenzione: alcuni Paesi extra-UE (es. USA sales tax, UK VAT) " +
             "possono richiedere una registrazione locale."],
    };
  }
  return {
    regime: "IVA nazionale (verifica caso specifico)",
    rate: domesticRate, vat: round2(amount * domesticRate / 100), counts_oss: false,
    norma: "Art. 7-ter / 7-septies DPR 633/72 — da verificare",
    dicitura: `Operazione imponibile IVA ${aliquota(domesticRate)}%.`,
    note: ["Caso non standard: fai confermare il trattamento dal commercialista."],
  };
}

/* "10.000" come lo scrive Python con {:,.0f} e poi la virgola italiana */
function sogliaTesto() {
  return Math.trunc(OSS_THRESHOLD).toLocaleString("en-US").replace(/,/g, ".");
}

/* =====================================================================
   5. CONTRATTO — gemella di contratto-parlante/app.py
   ===================================================================== */

function euro(n) {
  // 1500.5 -> "1.500,50", come il filtro euro delle app
  const fisso = Math.abs(round2(n)).toFixed(2);
  const [intero, dec] = fisso.split(".");
  const conPunti = intero.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return (n < 0 ? "-" : "") + conPunti + "," + dec;
}

function dataIt(d) {
  const gg = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  return `${gg}/${mm}/${d.getFullYear()}`;
}

function generaContratto(input, oggiOpzionale) {
  // I segnaposto stanno QUI, non nella pagina: un contratto con il nome in
  // bianco e' peggio di nessun contratto, perche' sembra completo.
  const prestatore = (String(input.prestatore || "").trim()) || "[IL TUO NOME]";
  const cliente = (String(input.cliente || "").trim()) || "[NOME DEL CLIENTE]";
  const oggetto = (String(input.oggetto || "").trim()) || "[DESCRIZIONE DEL LAVORO]";

  const compenso = numero(input.compenso, 0);
  const giorni = Math.max(1, Math.trunc(numero(input.giorni, 30)));
  const accontoPct = Math.min(100, Math.max(0, Math.trunc(numero(input.acconto, 30))));
  const pagamento = Math.max(0, Math.trunc(numero(input.pagamento, 30)));

  const oggi = oggiOpzionale || new Date();
  const scadenza = new Date(oggi.getTime() + giorni * 86400000);
  const acconto = round2(compenso * accontoPct / 100);
  const saldo = round2(compenso - acconto);

  let righe = [
    "CONTRATTO DI PRESTAZIONE DI SERVIZI",
    "",
    `Tra ${prestatore} (di seguito "il Prestatore")`,
    `e ${cliente} (di seguito "il Committente"),`,
    `in data ${dataIt(oggi)} si conviene quanto segue.`,
    "",
    "1. OGGETTO",
    `Il Prestatore si impegna a eseguire: ${oggetto}.`,
    "Sono comprese le attivita' espressamente indicate in questo articolo.",
    "Ogni altra richiesta e' da considerarsi esclusa e verra' quotata a parte",
    "prima di essere eseguita (vedi art. 6).",
    "",
    "2. TEMPI",
    `La prestazione sara' completata entro il ${dataIt(scadenza)},`,
    `ossia entro ${giorni} giorni dalla data del presente accordo.`,
    "I termini si intendono sospesi nei periodi in cui il Prestatore resta in",
    "attesa di materiali, informazioni o approvazioni da parte del Committente.",
    "",
    "3. COMPENSO",
    `Il compenso pattuito e' di € ${euro(compenso)}, oltre IVA se dovuta.`,
  ];
  if (accontoPct > 0) {
    righe = righe.concat([
      `Il Committente versera' un acconto del ${accontoPct}%, pari a € ${euro(acconto)},`,
      "alla firma del presente accordo. L'attivita' avra' inizio dopo",
      `l'accredito dell'acconto. Il saldo di € ${euro(saldo)} sara' corrisposto`,
      "alla consegna.",
    ]);
  } else {
    righe.push("Il compenso sara' corrisposto per intero alla consegna.");
  }
  righe = righe.concat([
    `I pagamenti avvengono entro ${pagamento} giorni dalla data della fattura.`,
    "In caso di ritardo si applicano gli interessi di mora previsti dal",
    "D.Lgs. 231/2002.",
    "",
    "4. OBBLIGHI DEL COMMITTENTE",
    "Il Committente si impegna a fornire con tempestivita' materiali,",
    "informazioni e riscontri necessari all'esecuzione. I ritardi imputabili",
    "al Committente non sono a carico del Prestatore e spostano i termini",
    "di consegna di pari durata.",
    "",
    "5. REVISIONI",
    "Sono comprese due tornate di revisione sul lavoro consegnato.",
    "Le revisioni successive, e quelle che modificano scelte gia' approvate,",
    "sono trattate come modifiche ai sensi dell'art. 6.",
    "",
    "6. MODIFICHE ALL'OGGETTO",
    "Ogni richiesta che ecceda quanto descritto all'art. 1 sara' preventivata",
    "per iscritto e eseguita solo dopo accettazione scritta del Committente.",
    "Nessuna attivita' aggiuntiva si intende compresa nel compenso di cui",
    "all'art. 3 per il solo fatto di essere stata richiesta.",
    "",
    "7. PROPRIETA' DEL LAVORO",
    "I diritti di utilizzazione sul risultato della prestazione si trasferiscono",
    "al Committente al saldo integrale del compenso. Fino a quel momento",
    "restano in capo al Prestatore.",
    "Il Prestatore conserva il diritto di citare il lavoro nel proprio",
    "portfolio, salvo diverso accordo scritto.",
    "",
    "8. RECESSO",
    "Ciascuna parte puo' recedere con comunicazione scritta. In caso di recesso",
    "del Committente, e' dovuto il compenso per l'attivita' gia' svolta fino",
    "a quel momento, e l'acconto versato non e' restituibile.",
    "",
    "9. RISERVATEZZA",
    "Le parti si impegnano a non divulgare le informazioni riservate di cui",
    "vengano a conoscenza in ragione del presente accordo.",
    "",
    "10. FORO COMPETENTE",
    "Per ogni controversia e' competente il foro del luogo di residenza o sede",
    "del Prestatore, salvo diversa disposizione inderogabile di legge.",
    "",
    "",
    `Luogo e data: ________________________, ${dataIt(oggi)}`,
    "",
    `Il Prestatore (${prestatore})        Il Committente (${cliente})`,
    "",
    "_______________________              _______________________",
  ]);
  return righe.join("\n");
}

/* --------------------------------------------------------------------
   Esportazione: nel browser su window, sotto Node per il test di parita'
   -------------------------------------------------------------------- */
const MOTORI = {
  stimaScopeCreep, calcolaTariffa, checkPartitaIva, checkIban,
  decideVat, generaContratto,
  EU_VAT_RATES, EU_NAMES, OSS_THRESHOLD,
  round2, round1, round0, numero, euro, aliquota,
};

if (typeof module !== "undefined" && module.exports) module.exports = MOTORI;
if (typeof window !== "undefined") Object.assign(window, MOTORI);
