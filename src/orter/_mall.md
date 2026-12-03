---
# ─────────────────────────────────────────────────────────────
# MALL FÖR EN ÖRT
# Kopiera filen, döp den till <slug>.md (t.ex. basilika.md, fransk-dragon.md)
# och ta bort kommentarerna. Slugen blir adressen, orter/<slug>.html, och
# är det som står i bytMot.
# Lägg buketten, till kortet i listan, i src/assets/icons/orter/<slug>.svg
# (stående, ca 3:4), och omslaget med utspridda blad, överst på örtens
# sida, i src/assets/covers/orter/<slug>.svg (1536 × 864).
# Själva mallen byggs inte (eleventy.config.js hoppar över den).
# Hur texten skrivs står i docs/orter/skrivprompt.md.
#
# Alla fält är obligatoriska utom alias, sasong, recept, odla och
# braAttVeta. Testet: går det inte att fylla i för lagerblad är det
# inte ett fält.
# ─────────────────────────────────────────────────────────────
namn: ""
# Botaniskt namn. Har tvillingen samma art, ta med varietet eller sort.
latin: ""
# Omslaget: namnet och hur bladen ser ut.
# T.ex. "Basilika, stora blanka blad med tydliga nerver".
bildAlt: ""
# rosa | lavendel | smör. Färgen bakom buketten på kortet och
# omslaget. Inte samma färg som blommorna eller stjälkarna, och inte
# samma som örterna före och efter i bokstavsordning (testet säger till).
bakgrund: rosa
# Andra namn som någon kan söka på, svenska eller utländska. Tomt är ok.
alias: []

# mjuk | hård. Hård betyder att den tål att ligga med i grytan från
# början. Visas som "i på slutet" eller "i från början".
typ: mjuk
# 1–2 av: frisk, anis, citrus, mynta, lök, selleri, kryddig, kåda, syrlig.
# Den första visas på kortet och sidan, filtret hittar örten på båda.
smak: []
# hackad | i olja | hel | torka. Bästa sättet att spara den länge.
frysa: hackad
# butik | specialbutik | odla | vilt | grönsaker
hitta: butik
# När den finns eller är som bäst, om det inte är året runt.
# T.ex. "april–maj". Tomt annars.
sasong: ""
# 2–5 av: fisk, skaldjur, kött, kyckling, ägg, potatis, tomat,
# grönsaker, sallad, soppa, sött, dryck
passar: []

# INTRO: hur bladen ser ut och hur den doftar eller smakar. Två meningar,
# 15–30 ord. Visas på kortet och överst på sidan, utan rubrik. Har den en
# tvilling säger första meningen vad som skiljer dem.
intro: ""

# NAMNET: vad namnet betyder och var det kommer ifrån, och en daterad
# eller platsad detalj som är sann. 2–3 meningar.
namnet: ""

# KNIV OCH VÄRME: en fysisk egenskap hos bladet eller stjälken och vad den
# gör i köket. 2–3 meningar. Inget "passar till" här.
knivOchVarme: ""

# PASSAR TILL: 1–3 namngivna rätter. Inget "därför", det står ovan.
passarTill: ""

# BYT MOT: slugs till 1–2 andra örter i samlingen. Tvillingen först.
bytMot: []

# RECEPT: korten längst ner på sidan. 1–4 filnamn i src/recept/ utan .md.
# Minirecepten först, sedan högst en större rätt. Bara recept som finns.
# Receptets sida länkar tillbaka till örten.
recept: []

# ODLA: valfritt. Ett odlingsrecept i arkivet (categories: [garden]),
# t.ex. 247-dela-basilika. Tomt annars.
odla: ""

# HÅLL DEN FRÄSCH: hur den förvaras färsk hemma, för just den här örten.
# 1–3 meningar. Sidan lägger till en rad om frysa efter.
hallFrasch: ""

# RÄDDA EN REST: örten som den brukar se ut när den blivit över, gärna
# ihop med en annan konkret rest, sedan metoden i 2–3 meningar. Inte
# samma sak som något av korten.
raddaEnRest: ""

# BRA ATT VETA: valfritt. Förväxling, allergen eller något annat läsaren
# måste veta. Obligatoriskt för ramslok, tradgardssyra, bladselleri och
# selleriblad. 1–3 meningar.
braAttVeta: ""
---
