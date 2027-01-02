/**
 * Every country and territory (ISO 3166-1, plus Kosovo) with the currency in use there (ISO 4217), as of January 2027.
 * For the admin currency form only. Where customers may travel is src/data/countries.ts (ELIG-2), a shorter list.
 */
import { COUNTRIES } from "@/data/countries";
import { CURRENCY_META, currencyMeta } from "@/data/currencies";

export type IsoCountry = { iso2: string; name: string; currency: string };

// ISO2|Name|Currency
const RAW = `AF|Afghanistan|AFN;AX|Åland Islands|EUR;AL|Albania|ALL;DZ|Algeria|DZD;AS|American Samoa|USD;AD|Andorra|EUR;AO|Angola|AOA;AI|Anguilla|XCD;AG|Antigua and Barbuda|XCD;AR|Argentina|ARS;AM|Armenia|AMD;AW|Aruba|AWG;AU|Australia|AUD;AT|Austria|EUR;AZ|Azerbaijan|AZN;BS|Bahamas|BSD;BH|Bahrain|BHD;BD|Bangladesh|BDT;BB|Barbados|BBD;BY|Belarus|BYN;BE|Belgium|EUR;BZ|Belize|BZD;BJ|Benin|XOF;BM|Bermuda|BMD;BT|Bhutan|BTN;BO|Bolivia|BOB;BA|Bosnia and Herzegovina|BAM;BW|Botswana|BWP;BV|Bouvet Island|NOK;BR|Brazil|BRL;IO|British Indian Ocean Territory|USD;VG|British Virgin Islands|USD;BN|Brunei|BND;BG|Bulgaria|EUR;BF|Burkina Faso|XOF;BI|Burundi|BIF;KH|Cambodia|KHR;CM|Cameroon|XAF;CA|Canada|CAD;CV|Cape Verde|CVE;BQ|Caribbean Netherlands|USD;KY|Cayman Islands|KYD;CF|Central African Republic|XAF;TD|Chad|XAF;CL|Chile|CLP;CN|China|CNY;CX|Christmas Island|AUD;CC|Cocos (Keeling) Islands|AUD;CO|Colombia|COP;KM|Comoros|KMF;CG|Congo|XAF;CD|Congo (DRC)|CDF;CK|Cook Islands|NZD;CR|Costa Rica|CRC;CI|Côte d'Ivoire|XOF;HR|Croatia|EUR;CU|Cuba|CUP;CW|Curaçao|XCG;CY|Cyprus|EUR;CZ|Czechia|CZK;DK|Denmark|DKK;DJ|Djibouti|DJF;DM|Dominica|XCD;DO|Dominican Republic|DOP;EC|Ecuador|USD;EG|Egypt|EGP;SV|El Salvador|USD;GQ|Equatorial Guinea|XAF;ER|Eritrea|ERN;EE|Estonia|EUR;SZ|Eswatini|SZL;ET|Ethiopia|ETB;FK|Falkland Islands|FKP;FO|Faroe Islands|DKK;FJ|Fiji|FJD;FI|Finland|EUR;FR|France|EUR;GF|French Guiana|EUR;PF|French Polynesia|XPF;TF|French Southern Territories|EUR;GA|Gabon|XAF;GM|Gambia|GMD;GE|Georgia|GEL;DE|Germany|EUR;GH|Ghana|GHS;GI|Gibraltar|GIP;GR|Greece|EUR;GL|Greenland|DKK;GD|Grenada|XCD;GP|Guadeloupe|EUR;GU|Guam|USD;GT|Guatemala|GTQ;GG|Guernsey|GBP;GN|Guinea|GNF;GW|Guinea-Bissau|XOF;GY|Guyana|GYD;HT|Haiti|HTG;HM|Heard and McDonald Islands|AUD;HN|Honduras|HNL;HK|Hong Kong|HKD;HU|Hungary|HUF;IS|Iceland|ISK;IN|India|INR;ID|Indonesia|IDR;IR|Iran|IRR;IQ|Iraq|IQD;IE|Ireland|EUR;IM|Isle of Man|GBP;IL|Israel|ILS;IT|Italy|EUR;JM|Jamaica|JMD;JP|Japan|JPY;JE|Jersey|GBP;JO|Jordan|JOD;KZ|Kazakhstan|KZT;KE|Kenya|KES;KI|Kiribati|AUD;XK|Kosovo|EUR;KW|Kuwait|KWD;KG|Kyrgyzstan|KGS;LA|Laos|LAK;LV|Latvia|EUR;LB|Lebanon|LBP;LS|Lesotho|LSL;LR|Liberia|LRD;LY|Libya|LYD;LI|Liechtenstein|CHF;LT|Lithuania|EUR;LU|Luxembourg|EUR;MO|Macao|MOP;MG|Madagascar|MGA;MW|Malawi|MWK;MY|Malaysia|MYR;MV|Maldives|MVR;ML|Mali|XOF;MT|Malta|EUR;MH|Marshall Islands|USD;MQ|Martinique|EUR;MR|Mauritania|MRU;MU|Mauritius|MUR;YT|Mayotte|EUR;MX|Mexico|MXN;FM|Micronesia|USD;MD|Moldova|MDL;MC|Monaco|EUR;MN|Mongolia|MNT;ME|Montenegro|EUR;MS|Montserrat|XCD;MA|Morocco|MAD;MZ|Mozambique|MZN;MM|Myanmar|MMK;NA|Namibia|NAD;NR|Nauru|AUD;NP|Nepal|NPR;NL|Netherlands|EUR;NC|New Caledonia|XPF;NZ|New Zealand|NZD;NI|Nicaragua|NIO;NE|Niger|XOF;NG|Nigeria|NGN;NU|Niue|NZD;NF|Norfolk Island|AUD;KP|North Korea|KPW;MK|North Macedonia|MKD;MP|Northern Mariana Islands|USD;NO|Norway|NOK;OM|Oman|OMR;PK|Pakistan|PKR;PW|Palau|USD;PS|Palestinian Territories|ILS;PA|Panama|PAB;PG|Papua New Guinea|PGK;PY|Paraguay|PYG;PE|Peru|PEN;PH|Philippines|PHP;PN|Pitcairn Islands|NZD;PL|Poland|PLN;PT|Portugal|EUR;PR|Puerto Rico|USD;QA|Qatar|QAR;RE|Réunion|EUR;RO|Romania|RON;RU|Russian Federation|RUB;RW|Rwanda|RWF;BL|Saint Barthélemy|EUR;SH|Saint Helena|SHP;KN|Saint Kitts and Nevis|XCD;LC|Saint Lucia|XCD;MF|Saint Martin|EUR;PM|Saint Pierre and Miquelon|EUR;VC|Saint Vincent and the Grenadines|XCD;WS|Samoa|WST;SM|San Marino|EUR;ST|São Tomé and Príncipe|STN;SA|Saudi Arabia|SAR;SN|Senegal|XOF;RS|Serbia|RSD;SC|Seychelles|SCR;SL|Sierra Leone|SLE;SG|Singapore|SGD;SX|Sint Maarten|XCG;SK|Slovakia|EUR;SI|Slovenia|EUR;SB|Solomon Islands|SBD;SO|Somalia|SOS;ZA|South Africa|ZAR;GS|South Georgia and South Sandwich Islands|GBP;KR|South Korea|KRW;SS|South Sudan|SSP;ES|Spain|EUR;LK|Sri Lanka|LKR;SD|Sudan|SDG;SR|Suriname|SRD;SJ|Svalbard and Jan Mayen|NOK;SE|Sweden|SEK;CH|Switzerland|CHF;SY|Syria|SYP;TW|Taiwan|TWD;TJ|Tajikistan|TJS;TZ|Tanzania|TZS;TH|Thailand|THB;TL|Timor-Leste|USD;TG|Togo|XOF;TK|Tokelau|NZD;TO|Tonga|TOP;TT|Trinidad and Tobago|TTD;TN|Tunisia|TND;TR|Türkiye|TRY;TM|Turkmenistan|TMT;TC|Turks and Caicos Islands|USD;TV|Tuvalu|AUD;UM|U.S. Outlying Islands|USD;VI|U.S. Virgin Islands|USD;UG|Uganda|UGX;UA|Ukraine|UAH;AE|United Arab Emirates|AED;GB|United Kingdom|GBP;US|United States|USD;UY|Uruguay|UYU;UZ|Uzbekistan|UZS;VU|Vanuatu|VUV;VA|Vatican City|EUR;VE|Venezuela|VES;VN|Vietnam|VND;WF|Wallis and Futuna|XPF;EH|Western Sahara|MAD;YE|Yemen|YER;ZM|Zambia|ZMW;ZW|Zimbabwe|ZWG`;

export const ISO_COUNTRIES: IsoCountry[] = RAW.split(";").map((row) => {
  const [iso2, name, currency] = row.split("|");
  return { iso2, name, currency };
});

const BY_ISO = new Map(ISO_COUNTRIES.map((c) => [c.iso2, c]));
export const isoCountry = (iso2: string) => BY_ISO.get(iso2);

/** the home currency: customers pay and receive it, so it cannot be one of the listed currencies */
export const HOME_CURRENCY = "INR";

const CODES = new Set(ISO_COUNTRIES.map((c) => c.currency));
export const isIsoCurrency = (code: string) => CODES.has(code);

/** Countries stored with a currency. The seeded destination list counts too: Zimbabwe is there under USD. */
export function countriesUsing(code: string): { iso2: string; name: string }[] {
  const extra = new Set(COUNTRIES.filter((c) => c.currency === code).map((c) => c.iso2));
  return ISO_COUNTRIES.filter((c) => c.currency === code || extra.has(c.iso2)).map(({ iso2, name }) => ({ iso2, name }));
}

/** Flags staff can choose from: one per country, and the EU. All are in public/flags. */
export const FLAGS: { iso2: string; name: string }[] = [{ iso2: "EU", name: "European Union" }, ...ISO_COUNTRIES.map(({ iso2, name }) => ({ iso2, name }))];
const FLAG_CODES = new Set(FLAGS.map((f) => f.iso2));
export const isFlag = (iso2: string) => FLAG_CODES.has(iso2);

const SHARED_FLAG: Record<string, string> = { EUR: "EU", USD: "US" };
export const defaultFlag = (code: string, pickedCountry?: string) => SHARED_FLAG[code] ?? pickedCountry ?? currencyMeta(code)?.flag ?? ISO_COUNTRIES.find((c) => c.currency === code)?.iso2 ?? null;

/** Banknote pictures that come with the site, in public/currencies. */
export const BUNDLED_IMAGES = CURRENCY_META.map((c) => ({ code: c.code, path: `/currencies/${c.code}.webp` }));
export const isBundledImage = (path: string) => BUNDLED_IMAGES.some((i) => i.path === path);

const names = new Intl.DisplayNames("en", { type: "currency" });
export const currencyName = (code: string) => currencyMeta(code)?.name ?? names.of(code) ?? code;

/** Where Intl knows only the code, or a bare "$" that could be any dollar. */
const SYMBOLS: Record<string, string> = {
  ARS: "AR$", AWG: "ƒ", BBD: "Bds$", BMD: "BD$", BND: "B$", BSD: "B$", BTN: "Nu.", BYN: "Br", BZD: "BZ$", CLP: "CLP$", COP: "COL$", CVE: "Esc",
  ERN: "Nfk", ETB: "Br", FJD: "FJ$", FKP: "FK£", GMD: "D", GYD: "G$", HTG: "G", IRR: "﷼", ISK: "kr", JMD: "J$", KES: "KSh", KYD: "CI$", LRD: "L$", LSL: "L", MDL: "L",
  MKD: "ден", MOP: "MOP$", MVR: "Rf", MWK: "MK", MZN: "MT", NAD: "N$", PAB: "B/.", PEN: "S/", PGK: "K", RSD: "дин", SBD: "SI$", SCR: "Rs", SLE: "Le", SOS: "Sh", SRD: "Sr$",
  SZL: "E", TMT: "m", TTD: "TT$", TZS: "TSh", UGX: "USh", UYU: "$U", UZS: "soʻm", VES: "Bs.", VUV: "VT", WST: "WS$", XPF: "₣", YER: "﷼", ZWG: "ZiG",
};
const intlSymbol = (code: string, currencyDisplay: "symbol" | "narrowSymbol") =>
  new Intl.NumberFormat("en", { style: "currency", currency: code, currencyDisplay }).formatToParts(1).find((p) => p.type === "currency")?.value ?? code;

export function currencySymbol(code: string): string {
  const known = currencyMeta(code)?.symbol ?? SYMBOLS[code];
  if (known) return known;
  const symbol = intlSymbol(code, "symbol");
  return symbol !== code ? symbol : intlSymbol(code, "narrowSymbol");
}
