// Generated from the ICANN section of the Public Suffix List (publicsuffix.org), 8 Dec 2026, checked against IANA's
// root zone list (data.iana.org/TLD/tlds-alpha-by-domain.txt, version 2026120800), which added the TLDs the PSL writes
// only as wildcards ("*.bd") or leaves out (za, merck, web, wed). WEB_TLDS holds every ASCII top-level domain of three
// or more letters, CC_TLDS every two-letter one (country codes; "brk.bx" is a stock ticker, since .bx does not exist),
// and IDN_TLDS every one written in another script (.рф, .中国), as a browser shows it; IDN_ASCII_TLDS is IDN_TLDS in
// ASCII (xn--p1ai), generated from it with node:url domainToASCII. A few retired ones the PSL still lists are kept:
// a caution on a name ending in one costs nothing.
// To refresh: take the top-level entries (no dot) and wildcard entries ("*.x") between "BEGIN ICANN DOMAINS" and
// "END ICANN DOMAINS", and add any ASCII entry of IANA's list not yet in them.
// Regex metacharacters never occur in them.
/** Space-separated, lower case. */
export const WEB_TLDS =
  "aaa aarp abb abbott abbvie abc able abogado abudhabi academy accenture accountant " +
  "accountants aco actor ads adult aeg aero aetna afl africa agakhan agency " +
  "aig airbus airforce airtel akdn alibaba alipay allfinanz allstate ally alsace alstom " +
  "amazon americanexpress americanfamily amex amfam amica amsterdam analytics android anquan anz aol " +
  "apartments app apple aquarelle arab aramco archi army arpa art arte asda " +
  "asia associates athleta attorney auction audi audible audio auspost author auto autos " +
  "avianca aws axa azure baby baidu banamex bananarepublic band bank bar barcelona " +
  "barclaycard barclays barefoot bargains baseball basketball bauhaus bayern bbc bbt bbva bcg " +
  "bcn beats beauty beer bentley berlin best bestbuy bet bharti bible bid " +
  "bike bing bingo bio biz black blackfriday blockbuster blog bloomberg blue bms " +
  "bmw bnpparibas boats boehringer bofa bom bond boo book booking bosch bostik " +
  "boston bot boutique box bradesco bridgestone broadway broker brother brussels build builders " +
  "business buy buzz bzh cab cafe cal call calvinklein cam camera camp " +
  "canon capetown capital capitalone car caravan cards care career careers cars casa " +
  "case cash casino cat catering catholic cba cbn cbre cbs center ceo " +
  "cern cfa cfd chanel channel charity chase chat cheap chintai christmas chrome " +
  "church cipriani circle cisco citadel citi citic city cityeats claims cleaning click " +
  "clinic clinique clothing cloud club clubmed coach codes coffee college cologne com " +
  "comcast commbank community company compare computer comsec condos construction consulting contact contractors " +
  "cooking cool coop corsica country coupon coupons courses cpa credit creditcard creditunion " +
  "cricket crown crs cruise cruises cuisinella cymru cyou dabur dad dance data " +
  "date dating datsun day dclk dds deal dealer deals degree delivery dell " +
  "deloitte delta democrat dental dentist desi design dev dhl diamonds diet digital " +
  "direct directory discount discover dish diy dnp docs doctor dog domains dot " +
  "download drive dtv dubai dunlop dupont durban dvag dvr earth eat eco " +
  "edeka edu education email emerck energy engineer engineering enterprises epson equipment ericsson " +
  "erni esq estate etisalat eurovision eus events exchange expert exposed express extraspace " +
  "fage fail fairwinds faith family fan fans farm farmers fashion fast fedex " +
  "feedback ferrari ferrero fidelity fido film final finance financial fire firestone firmdale " +
  "fish fishing fit fitness flickr flights flir florist flowers fly foo food " +
  "football ford forex forsale forum foundation fox free fresenius frl frogans frontdoor " +
  "frontier ftr fujitsu fun fund furniture futbol fyi gal gallery gallo gallup " +
  "game games gap garden gay gbiz gdn gea gent genting george ggee " +
  "gift gifts gives giving glass gle global globo gmail gmbh gmo gmx " +
  "godaddy gold goldpoint golf goo goodyear goog google gop got gov grainger " +
  "graphics gratis green gripe grocery group guardian gucci guge guide guitars guru " +
  "hair hamburg hangout haus hbo hdfc hdfcbank health healthcare help helsinki here " +
  "hermes hiphop hisamitsu hitachi hiv hkt hockey holdings holiday homedepot homegoods homes " +
  "homesense honda horse hospital host hosting hot hotels hotmail house how hsbc " +
  "hughes hyatt hyundai ibm icbc ice icu ieee ifm ikano imamat imdb " +
  "immo immobilien inc industries infiniti info ing ink institute insurance insure int " +
  "international intuit investments ipiranga irish ismaili ist istanbul itau itv jaguar java " +
  "jcb jeep jetzt jewelry jio jll jmp jnj jobs joburg jot joy " +
  "jpmorgan jprs juegos juniper kaufen kddi kerryhotels kerrylogistics kerryproperties kfh kia kids " +
  "kim kinder kindle kitchen kiwi koeln komatsu kosher kpmg kpn krd kred " +
  "kuokgroup kyoto lacaixa lamborghini lamer lancaster land landrover lanxess lasalle lat latino " +
  "latrobe law lawyer lds lease leclerc lefrak legal lego lexus lgbt lidl " +
  "life lifeinsurance lifestyle lighting like lilly limited limo lincoln link lipsy live " +
  "living llc llp loan loans locker locus lol london lotte lotto love " +
  "lpl lplfinancial ltd ltda lundbeck luxe luxury madrid maif maison makeup man " +
  "management mango map market marketing markets marriott marshalls mattel mba mckinsey med " +
  "media meet melbourne meme memorial men menu merckmsd miami microsoft mil mini " +
  "mint mit mitsubishi mlb mls mma mobi mobile moda moe moi mom " +
  "monash money monster mormon mortgage moscow moto motorcycles mov movie msd mtn " +
  "mtr museum music nab nagoya name natura navy nba nec net netbank " +
  "netflix network neustar new news next nextdirect nexus nfl ngo nhk nico " +
  "nike nikon ninja nissan nissay nokia norton now nowruz nowtv nra nrw " +
  "ntt nyc obi observer office okinawa olayan olayangroup oldnavy ollo omega one " +
  "ong onion onl online ooo open oracle orange org organic origins osaka " +
  "otsuka ott ovh page panasonic paris pars partners parts party pay pccw " +
  "pet pfizer pharmacy phd philips phone photo photography photos physio pics pictet " +
  "pictures pid pin ping pink pioneer pizza place play playstation plumbing plus " +
  "pnc pohl poker politie porn post pramerica praxi press prime pro prod " +
  "productions prof progressive promo properties property protection pru prudential pub pwc qpon " +
  "quebec quest racing radio read realestate realtor realty recipes red redstone redumbrella " +
  "rehab reise reisen reit reliance ren rent rentals repair report republican rest " +
  "restaurant review reviews rexroth rich richardli ricoh ril rio rip rocher rocks " +
  "rodeo rogers room rsvp rugby ruhr run rwe ryukyu saarland safe safety " +
  "sakura sale salon samsclub samsung sandvik sandvikcoromant sanofi sap sarl sas save " +
  "saxo sbi sbs sca scb schaeffler schmidt scholarships school schule schwarz science " +
  "scot search seat secure security seek select sener services seven sew sex " +
  "sexy sfr shangrila sharp shaw shell shia shiksha shoes shop shopping shouji " +
  "show showtime silk sina singles site ski skin sky skype sling smart " +
  "smile sncf soccer social softbank software sohu solar solutions song sony soy " +
  "spa space sport spot srl stada staples star statebank statefarm stc stcgroup " +
  "stockholm storage store stream studio study style sucks supplies supply support surf " +
  "surgery suzuki swatch swiss sydney systems tab taipei talk taobao target tatamotors " +
  "tatar tattoo tax taxi tci tdk team tech technology tel temasek tennis " +
  "teva thd theater theatre tiaa tickets tienda tips tires tirol tjmaxx tjx " +
  "tkmaxx tmall today tokyo tools top toray toshiba total tours town toyota " +
  "toys trade trading training travel travelers travelersinsurance trust trv tube tui tunes " +
  "tushu tvs ubank ubs unicom university uno uol ups vacations vana vanguard " +
  "vegas ventures verisign versicherung vet viajes video vig viking villas vin vip " +
  "virgin visa vision viva vivo vlaanderen vodka volkswagen volvo vote voting voto " +
  "voyage wales walmart walter wang wanggou watch watches weather weatherchannel webcam weber " +
  "website wedding weibo weir whoswho wien wiki williamhill win windows wine winners " +
  "wme wolterskluwer woodside work works world wow wtc wtf xbox xerox xfinity " +
  "xihuan xin xxx xyz yachts yahoo yamaxun yandex yodobashi yoga yokohama you " +
  "youtube yun zappos zara zero zip zone zuerich " +
  // in IANA's root zone list but not as a bare PSL entry
  "merck web wed";

/** Space-separated, as written in their own scripts. */
export const IDN_TLDS =
  "vermögensberater vermögensberatung ελ ευ бг бел дети ею католик ком мкд мон " +
  "москва онлайн орг рус рф сайт срб укр қаз հայ ישראל קום " +
  "ابوظبي اتصالات ارامكو الاردن البحرين الجزائر السعودية السعوديه السعودیة السعودیۃ العليان المغرب " +
  "اليمن امارات ايران ایران بارت بازار بيتك بھارت تونس سودان سوريا سورية " +
  "شبكة عراق عرب عمان فلسطين قطر كاثوليك كوم مصر مليسيا موريتانيا موقع " +
  "همراه پاكستان پاکستان ڀارت कॉम नेट भारत भारतम् भारोत संगठन বাংলা ভারত " +
  "ভাৰত ਭਾਰਤ ભારત ଭାରତ இந்தியா இலங்கை சிங்கப்பூர் భారత్ ಭಾರತ ഭാരതം ලංකා คอม " +
  "ไทย ລາວ გე みんな アマゾン クラウド グーグル コム ストア セール ファッション ポイント " +
  "世界 中信 中国 中國 中文网 亚马逊 企业 佛山 信息 健康 八卦 公司 " +
  "公益 台湾 台灣 商城 商店 商标 嘉里 嘉里大酒店 在线 大拿 天主教 娱乐 " +
  "家電 广东 微博 慈善 我爱你 手机 招聘 政务 政府 新加坡 新闻 时尚 " +
  "書籍 机构 淡马锡 游戏 澳門 澳门 点看 移动 组织机构 网址 网店 网站 " +
  "网络 联通 臺灣 谷歌 购物 通販 集团 電訊盈科 飞利浦 食品 餐厅 香格里拉 " +
  "香港 닷넷 닷컴 삼성 한국";

/** IDN_TLDS in the ASCII form a browser's address bar also takes (xn--p1ai is .рф), from node:url domainToASCII. */
export const IDN_ASCII_TLDS =
  "xn--vermgensberater-ctb xn--vermgensberatung-pwb xn--qxam xn--qxa6a xn--90ae xn--90ais xn--d1acj3b " +
  "xn--e1a4c xn--80aqecdr1a xn--j1aef xn--d1alf xn--l1acc xn--80adxhks xn--80asehdb xn--c1avg xn--p1acf " +
  "xn--p1ai xn--80aswg xn--90a3ac xn--j1amh xn--80ao21a xn--y9a3aq xn--4dbrk0ce xn--9dbq2a " +
  "xn--mgbca7dzdo xn--mgbaakc7dvf xn--mgba3a3ejt xn--mgbayh7gpa xn--mgbcpq6gpa1a xn--lgbbat1ad8j " +
  "xn--mgberp4a5d4ar xn--mgbqly7cvafr xn--mgberp4a5d4a87g xn--mgbqly7c0a67fbc xn--mgba7c0bbn0a " +
  "xn--mgbc0a9azcg xn--mgb2ddes xn--mgbaam7a8h xn--mgba3a4fra xn--mgba3a4f16a xn--mgbbh1a xn--mgbab2bd " +
  "xn--ngbe9e0a xn--mgbbh1a71e xn--pgbs0dh xn--mgbpl2fh xn--mgbtf8fl xn--ogbpf8fl xn--ngbc5azd " +
  "xn--mgbtx2b xn--ngbrx xn--mgb9awbf xn--ygbi2ammx xn--wgbl6a xn--mgbi4ecexp xn--fhbei xn--wgbh1c " +
  "xn--mgbx4cd0ab xn--mgbah1a3hjkrd xn--4gbrim xn--mgbt3dhd xn--mgbai9a5eva00b xn--mgbai9azgqp6j " +
  "xn--mgbgu82a xn--11b4c3d xn--c2br7g xn--h2brj9c xn--h2breg3eve xn--h2brj9c8c xn--i1b6b1a6a2e " +
  "xn--54b7fta0cc xn--45brj9c xn--45br5cyl xn--s9brj9c xn--gecrj9c xn--3hcrj9c xn--xkc2dl3a5ee0h " +
  "xn--xkc2al3hye2a xn--clchc0ea0b2g2a9gcd xn--fpcrj9c3d xn--2scrj9c xn--rvc1e0am3e xn--fzc2c9e2c " +
  "xn--42c2d9a xn--o3cw4h xn--q7ce6a xn--node xn--q9jyb4c xn--cckwcxetd xn--gckr3f0f xn--qcka1pmc " +
  "xn--tckwe xn--cck2b3b xn--1ck2e1b xn--bck1b9a5dre4c xn--eckvdtc9d xn--rhqv96g xn--fiq64b xn--fiqs8s " +
  "xn--fiqz9s xn--fiq228c5hs xn--jlq480n2rg xn--vhquv xn--1qqw23a xn--vuq861b xn--nyqy26a xn--45q11c " +
  "xn--55qx5d xn--55qw42g xn--kprw13d xn--kpry57d xn--czru2d xn--czrs0t xn--czr694b xn--w4rs40l " +
  "xn--w4r85el8fhu5dnra xn--3ds443g xn--pssy2u xn--tiq49xqyj xn--fjq720a xn--fct429k xn--xhq521b " +
  "xn--9krt00a xn--30rr7y xn--6qq986b3xl xn--kput3i xn--otu796d xn--zfr164b xn--mxtq1m xn--yfro4i67o " +
  "xn--efvy88h xn--9et52u xn--rovu88b xn--nqv7f xn--b4w605ferd xn--unup4y xn--mix891f xn--mix082f " +
  "xn--3pxu8k xn--6frz82g xn--nqv7fs00ema xn--ses554g xn--hxt814e xn--5tzm5g xn--io0a7i xn--8y0a063a " +
  "xn--nnx388a xn--flw351e xn--g2xx48c xn--gk3at1e xn--3bst00m xn--fzys8d69uvgm xn--kcrx77d1x4a " +
  "xn--jvr189m xn--imr513n xn--5su34j936bgsg xn--j6w193g xn--t60b56a xn--mk1bu44c xn--cg4bki " +
  "xn--3e0b707e";

/** Space-separated, lower case. */
export const CC_TLDS =
  "ac ad ae af ag ai al am ao aq ar as at au aw ax az ba bb be bf bg bh bi bj bm bn bo br bs " +
  "bt bv bw by bz ca cc cd cf cg ch ci cl cm cn co cr cu cv cw cx cy cz de dj dk dm do dz ec " +
  "ee eg es et eu fi fj fm fo fr ga gb gd ge gf gg gh gi gl gm gn gp gq gr gs gt gu gw gy hk " +
  "hm hn hr ht hu id ie il im in io iq ir is it je jo jp ke kg ki km kn kp kr kw ky kz la lb " +
  "lc li lk lr ls lt lu lv ly ma mc md me mg mh mk ml mn mo mp mq mr ms mt mu mv mw mx my mz " +
  "na nc ne nf ng ni nl no nr nu nz om pa pe pf ph pk pl pm pn pr ps pt pw py qa re ro rs ru " +
  "rw sa sb sc sd se sg sh si sj sk sl sm sn so sr ss st su sv sx sy sz tc td tf tg th tj tk " +
  "tl tm tn to tr tt tv tw tz ua ug uk us uy uz va vc ve vg vi vn vu wf ws ye yt zm zw " +
  // the PSL writes these only as wildcards ("*.bd"), or not at all (za)
  "bd ck er fk jm kh mm np pg za";
