/**
 * Country calling codes (ITU E.164) for the callback and enquiry forms. Orders and OTP stay +91 only.
 * NANP countries with their own area code are listed with it (+1246), so only the last 7 digits are typed;
 * those with several area codes use +1.
 */
import { COUNTRIES } from "@/data/countries";

const RAW =
  "AF93 AL355 DZ213 AD376 AO244 AG1268 AR54 AM374 AU61 AT43 AZ994 BS1242 BH973 BD880 BB1246 BY375 BE32 BZ501 BJ229 BO591 BA387 BW267 BR55 BN673 BG359 BF226 BI257 KH855 CM237 CA1 CV238 CF236 TD235 CL56 CN86 CO57 KM269 CG242 CD243 CR506 CI225 HR385 CU53 CY357 CZ420 DK45 DJ253 DM1767 DO1 EC593 EG20 SV503 GQ240 ER291 EE372 SZ268 ET251 FJ679 FI358 FR33 GA241 GM220 GE995 DE49 GH233 GR30 GD1473 GT502 GN224 GW245 GY592 HT509 HN504 HK852 HU36 IS354 ID62 IR98 IQ964 IE353 IL972 IT39 JM1 JP81 JO962 KZ7 KE254 KI686 KW965 KG996 LA856 LV371 LB961 LS266 LR231 LY218 LI423 LT370 LU352 MO853 MG261 MW265 MY60 MV960 ML223 MT356 MH692 MR222 MU230 MX52 FM691 MD373 MC377 MN976 ME382 MA212 MZ258 MM95 NA264 NR674 NL31 NZ64 NI505 NE227 NG234 KP850 MK389 NO47 OM968 PK92 PW680 PA507 PG675 PY595 PE51 PH63 PL48 PT351 PR1 QA974 RO40 RU7 RW250 KN1869 LC1758 VC1784 WS685 SM378 ST239 SA966 SN221 RS381 SC248 SL232 SG65 SK421 SI386 SB677 SO252 ZA27 KR82 SS211 ES34 LK94 SD249 SR597 SE46 CH41 SY963 TW886 TJ992 TZ255 TH66 TL670 TG228 TO676 TT1868 TN216 TR90 TM993 TV688 UG256 UA380 AE971 GB44 US1 UY598 UZ998 VU678 VA39 VE58 VN84 YE967 ZM260 ZW263";

/** Not destinations we sell for, or without a flag file, but people do call from there. */
const EXTRA: [iso2: string, name: string, dial: string, flag: boolean][] = [
  ["IN", "India", "91", false],
  ["NP", "Nepal", "977", true],
  ["BT", "Bhutan", "975", true],
  ["AW", "Aruba", "297", false],
  ["BM", "Bermuda", "1441", false],
  ["KY", "Cayman Islands", "1345", false],
  ["CK", "Cook Islands", "682", false],
  ["CW", "Curaçao", "599", false],
  ["FO", "Faroe Islands", "298", false],
  ["GF", "French Guiana", "594", false],
  ["PF", "French Polynesia", "689", false],
  ["GI", "Gibraltar", "350", false],
  ["GL", "Greenland", "299", false],
  ["GP", "Guadeloupe", "590", false],
  ["GU", "Guam", "1671", false],
  ["XK", "Kosovo", "383", false],
  ["MQ", "Martinique", "596", false],
  ["NC", "New Caledonia", "687", false],
  ["PS", "Palestine", "970", false],
  ["RE", "Réunion", "262", false],
];

export type DialCountry = { iso2: string; name: string; dial: string; flag: boolean };

const NAMES = new Map(COUNTRIES.map((c) => [c.iso2, c.name]));

/** India first, then by name. */
export const DIAL_COUNTRIES: DialCountry[] = [
  ...RAW.split(" ").map((x) => ({ iso2: x.slice(0, 2), name: NAMES.get(x.slice(0, 2)) ?? x.slice(0, 2), dial: x.slice(2), flag: true })),
  ...EXTRA.map(([iso2, name, dial, flag]) => ({ iso2, name, dial, flag })),
].sort((a, b) => (a.iso2 === "IN" ? -1 : b.iso2 === "IN" ? 1 : a.name.localeCompare(b.name)));

export const dialCountry = (iso2: string) => DIAL_COUNTRIES.find((c) => c.iso2 === iso2) ?? DIAL_COUNTRIES[0];
