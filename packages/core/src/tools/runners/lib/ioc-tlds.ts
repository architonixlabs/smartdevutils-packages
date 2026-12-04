// Ported from the website (SmartDevUtils.Client features/security-tools/ioc-tlds.ts).
// A static subset of the IANA root zone (https://data.iana.org/TLD/tlds-alpha-by-domain.txt): the original generic
// TLDs, the country-code TLDs in active use and common newer generic TLDs. Used by "strict" mode so that
// filenames such as report.pdf are not read as domains. It is deliberately not the full list of ~1,400 TLDs.
// Note that some real TLDs are also file extensions (.zip, .mov, .py, .sh, .md), so names ending in them still match.

const GENERIC = `
com net org edu gov mil int arpa info biz name pro aero asia cat coop jobs mobi museum post tel travel xxx
app dev page ai io xyz top online site shop store club live tech space website icu vip cloud blog news link click
fun wiki work life world today email digital network solutions agency media group company center zone run cyou
buzz rest bar host press mov zip lol best fit cfd sbs bond monster quest support help services finance money bank
cam win bid loan date download racing review stream trade science party men faith accountant cricket webcam gdn
kim ink tokyo london berlin nyc moe ninja guru rocks systems software codes cool city studio design art photo
game games social chat team tools plus one land house global capital ltd llc inc
`;

const COUNTRY = `
ac ad ae af ag ai al am ao aq ar as at au aw ax az ba bb bd be bf bg bh bi bj bm bn bo bq br bs bt bw by bz
ca cc cd cf cg ch ci ck cl cm cn co cr cu cv cw cx cy cz de dj dk dm do dz ec ee eg er es et eu fi fj fk fm fo fr
ga gd ge gf gg gh gi gl gm gn gp gq gr gs gt gu gw gy hk hm hn hr ht hu id ie il im in iq ir is it je jm jo jp
ke kg kh ki km kn kp kr kw ky kz la lb lc li lk lr ls lt lu lv ly ma mc md me mg mh mk ml mm mn mo mp mq mr ms
mt mu mv mw mx my mz na nc ne nf ng ni nl no np nr nu nz om pa pe pf pg ph pk pl pm pn pr ps pt pw py qa re ro
rs ru rw sa sb sc sd se sg sh si sk sl sm sn so sr ss st su sv sx sy sz tc td tf tg th tj tk tl tm tn to tr tt
tv tw tz ua ug uk us uy uz va vc ve vg vi vn vu wf ws ye yt za zm zw
`;

export const KNOWN_TLDS: ReadonlySet<string> = new Set(`${GENERIC} ${COUNTRY}`.split(/\s+/).filter(Boolean));
