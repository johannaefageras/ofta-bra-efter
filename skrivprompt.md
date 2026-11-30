# Örter: så skrivs en ört

Det här är en prompt. Ge den till en AI tillsammans med en slug ur tabellen, till exempel "Skriv basilika". Den fungerar bäst i projektmappen (Claude Code), där den kan läsa pastasorterna och receptarkivet. I en vanlig chatt lämnar den `recept` tomt och föreslår recept i stället.

Tabellen och listorna nedan är Johannas beslut. Ändra dem här, inte i varje fil.

---

## Uppdraget

Du skriver en ört i samlingen **Örter** på oftabraefter.se. Sajten handlar om mat och om att ta vara på det som blir över, och namnet syftar på bäst före-datumet. Samlingen har 34 örter. Varje ört är en egen Markdown-fil, `src/orter/<slug>.md`, och all text står i front matter. Fälten blir örtens egen sida och dess kort i listan.

Samlingen är byggd som pastasamlingen. Läs `src/pasta/_mall.md` och två eller tre sorter i `src/pasta/` innan du börjar. Tonen ska vara densamma.

Du får en ört i taget. Lämna hela filen och två korta listor efter den (se "Så lämnar du").

## Vinkeln

Det halva knippet som slokar i kylen. Varje sida ska hjälpa läsaren att välja rätt ört, hantera den rätt och använda upp den. Därför finns fälten Håll den fräsch och Rädda en rest, och därför slutar sidan med kort till små recept: dressingar, såser, kryddblandningar.

## Tonen

- Svenska. Sakligt, konkret och lite torrt. Korta meningar.
- Det specifika före det allmänna: en namngiven rätt, en plats, ett årtal, en temperatur.
- Inga tankstreck och inga semikolon. Använd komma eller punkt.
- Inga säljord: fantastisk, perfekt, magisk, ett måste, smakexplosion, lyxig.
- Börja aldrig ett fält med "Det här är" eller "Det är".
- Ett fält får sluta med en torr mening, men bara om den är specifik. "Myntan hade ändå inte klarat vintern." i exemplet längst ner är en sådan.
- Läsaren är du. Ingen vi-form.
- Temperaturer skrivs "200 grader".
- Rätter heter det de heter på svenska, annars originalnamnet.

## Det som står ska stämma

- Hitta inte på årtal, platser, personer, citat eller historier. Är du osäker på en detalj, skriv en kortare mening som stämmer, eller stryk detaljen.
- Allt du inte är säker på listar du under "Att kontrollera".
- Inga hälsopåståenden, som lugnande, bra för magen eller antiinflammatorisk. Säkerhet, som förväxling och allergener, hör hemma i `braAttVeta`.

## Mallen

Kommentarerna förklarar fälten. Ta bort dem i filen du lämnar.

```markdown
---
# ─────────────────────────────────────────────────────────────
# MALL FÖR EN ÖRT
# Filen heter src/orter/<slug>.md, med slugen ur tabellen (basilika,
# fransk-dragon). Slugen blir adressen, orter/<slug>.html, och är det
# som står i bytMot. Buketten, till kortet i listan, ligger i
# src/assets/icons/orter/<slug>.svg, och omslaget med utspridda blad,
# överst på örtens sida, i src/assets/covers/orter/<slug>.svg.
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
# Andra namn som någon kan söka på, svenska eller utländska. Tomt är ok.
alias: []

# mjuk | hård. Hård betyder att den tål att ligga med i grytan från
# början. Ta värdet ur tabellen.
typ: mjuk
# 1–2 av: frisk, anis, citrus, mynta, lök, selleri, kryddig, kåda, syrlig.
# Ta värdet ur tabellen.
smak: []
# hackad | i olja | hel | torka. Bästa sättet att spara den länge.
frysa: hackad
# butik | specialbutik | odla | vilt | grönsaken. Ta värdet ur tabellen.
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
# gör i köket. Hur den skärs, om den svartnar, om stjälken går att använda,
# när den ska i och vad värmen gör med smaken. 2–3 meningar.
# Inget "passar till" här.
knivOchVarme: ""

# PASSAR TILL: 1–3 namngivna rätter. Inget "därför", det står ovan.
passarTill: ""

# BYT MOT: slugs till 1–2 andra örter i samlingen. Tvillingen först.
bytMot: []

# RECEPT: korten längst ner på sidan. 1–4 filnamn i src/recept/ utan .md.
# Minirecepten först, sedan högst en större rätt. Bara recept som finns.
recept: []

# ODLA: valfritt. Ett odlingsrecept i arkivet (categories: [garden]),
# t.ex. 247-dela-basilika. Tomt annars.
odla: ""

# HÅLL DEN FRÄSCH: hur den förvaras färsk hemma, för just den här örten.
# 1–3 meningar.
hallFrasch: ""

# RÄDDA EN REST: örten som den brukar se ut när den blivit över, gärna
# ihop med en annan konkret rest, sedan metoden i 2–3 meningar. Inte
# samma sak som något av korten.
raddaEnRest: ""

# BRA ATT VETA: valfritt. Förväxling, allergen eller något annat läsaren
# måste veta. Obligatoriskt för ramslök, trädgårdssyra, bladselleri och
# selleriblad. 1–3 meningar.
braAttVeta: ""
---
```

## Fälten

### Värdena

**typ**
- `mjuk`: bladen tål inte lång värme. Ska i på slutet eller serveras råa.
- `hård`: tål att ligga med i grytan från början och plockas ofta upp innan servering.

**smak**, 1–2 värden. Det första är det som syns på sidan.
- `frisk`, `anis`, `citrus`, `mynta`, `lök`, `selleri`, `kryddig`, `kåda`, `syrlig`

**frysa**
- `hackad`: hacka och frys i burk eller påse, och ta direkt ur frysen.
- `i olja`: hacka och frys i olja eller smält smör i isbitsform, eftersom bladen annars svartnar.
- `hel`: frys hela blad, kvistar eller bitar av stjälken.
- `torka`: torka hellre än att frysa.

**hitta**
- `butik`: finns i vanliga matbutiker, färsk eller i kruka, större delen av året.
- `specialbutik`: asiatiska livsmedelsbutiker eller saluhallar.
- `odla`: säljs sällan färsk, så odla själv eller köp en planta.
- `vilt`: plockas i naturen.
- `grönsaken`: följer med en grönsak du redan köper.

**passar**, 2–5 värden
- `fisk`, `skaldjur`, `kött`, `kyckling`, `ägg`, `potatis`, `tomat`, `grönsaker`, `sallad`, `soppa`, `sött`, `dryck`

### Texterna

Tillsammans ungefär 200 ord, och inte över 250: `intro`, `namnet`, `knivOchVarme`, `passarTill`, `hallFrasch` och `raddaEnRest`. `braAttVeta` räknas inte.

## Tabellen

Värdena för typ, smak och hitta är bestämda, så att filtren blir konsekventa. Använd dem. Tycker du att ett värde är fel, skriv det under "Att kontrollera" och behåll tabellens värde.

| Slug | Namn | Tvilling | typ | smak | hitta | sasong |
|---|---|---|---|---|---|---|
| basilika | Basilika | thaibasilika | mjuk | kryddig, anis | butik | |
| bladpersilja | Bladpersilja | kruspersilja | mjuk | frisk | butik | |
| bladselleri | Bladselleri | selleriblad | mjuk | selleri | odla | |
| bronsfankal | Bronsfänkål | fankalsblad | mjuk | anis | odla | |
| citrongras | Citrongräs | | hård | citrus | butik | |
| citronmeliss | Citronmeliss | | mjuk | citrus | odla | |
| citrontimjan | Citrontimjan | timjan | hård | citrus, kryddig | odla | |
| citronverbena | Citronverbena | | hård | citrus | odla | |
| dill | Dill | krondill | mjuk | frisk | butik | |
| dragon | Dragon | fransk-dragon | mjuk | anis | butik | |
| fankalsblad | Fänkålsblad | bronsfankal | mjuk | anis | grönsaken | |
| fransk-dragon | Fransk dragon | dragon | mjuk | anis | odla | |
| graslok | Gräslök | kinesisk-graslok | mjuk | lök | butik | |
| gronmynta | Grönmynta | pepparmynta | mjuk | mynta | butik | |
| kinesisk-graslok | Kinesisk gräslök | graslok | mjuk | lök | specialbutik | |
| koriander | Koriander | | mjuk | frisk | butik | |
| korvel | Körvel | | mjuk | anis | odla | |
| krondill | Krondill | dill | hård | frisk | butik | juli–augusti |
| kruspersilja | Kruspersilja | bladpersilja | mjuk | frisk | butik | |
| lagerblad | Lagerblad | | hård | kåda | butik | |
| lavendel | Lavendel | | hård | kåda | odla | |
| libbsticka | Libbsticka | | mjuk | selleri | odla | |
| mejram | Mejram | | mjuk | kryddig | odla | |
| oregano | Oregano | | hård | kryddig | butik | |
| pepparmynta | Pepparmynta | gronmynta | mjuk | mynta | odla | |
| ramslok | Ramslök | | mjuk | lök | vilt | april–maj |
| rosmarin | Rosmarin | | hård | kåda | butik | |
| salvia | Salvia | | hård | kåda, kryddig | butik | |
| selleriblad | Selleriblad | bladselleri | mjuk | selleri | grönsaken | |
| sommarkyndel | Sommarkyndel | vinterkyndel | hård | kryddig | odla | |
| thaibasilika | Thaibasilika | basilika | mjuk | anis, kryddig | specialbutik | |
| timjan | Timjan | citrontimjan | hård | kryddig | butik | |
| tradgardssyra | Trädgårdssyra | | mjuk | syrlig | odla | |
| vinterkyndel | Vinterkyndel | sommarkyndel | hård | kryddig | odla | |

## Tvillingarna

Tio par i tabellen ligger nära varandra. Varje sida ska stå på egna ben, men får inte upprepa sin tvilling.

- Introns första mening säger vad som skiljer örten från tvillingen.
- `namnet` handlar om det i namnet som skiljer dem åt: fransk, kinesisk, krus, citron, sommar och vinter, brons, kron.
- Tvillingen står först i `bytMot`.

Gränserna mellan paren:

- **dragon**: arten i allmänhet och den frösådda ryska dragonen, som är grövre och mildare. **fransk-dragon**: sorten som förökas med sticklingar och har mer anis.
- **bladselleri**: snittselleri, en selleri som odlas för bladens skull. **selleriblad**: bladen på blekselleri och rotselleri, det som annars slängs.
- **fankalsblad**: blasten på en fänkålsknöl. **bronsfankal**: kryddfänkål med brunröda blad, som odlas för bladen och fröna.
- **dill**: de unga bladen. **krondill**: dill som gått i blom, med kronorna och stjälken, till kräftor och inläggning.
- **graslok**: runda, ihåliga strån. **kinesisk-graslok**: platta blad med vitlökssmak.
- **gronmynta** och **pepparmynta**, **timjan** och **citrontimjan**, **basilika** och **thaibasilika**, **bladpersilja** och **kruspersilja**.
- **sommarkyndel**: ettårig och mildare. **vinterkyndel**: flerårig och skarpare.

## Bra att veta

Fältet är valfritt, men de här fyra örterna ska ha det:

- **ramslok**: kan förväxlas med liljekonvalj och tidlösa, som båda är giftiga. Lukten är inget säkert test när händerna redan luktar vitlök.
- **tradgardssyra**: innehåller oxalsyra, så den som lätt får njursten bör äta den med måtta.
- **bladselleri** och **selleriblad**: selleri är ett av de allergener som ska märkas ut på förpackad mat.

För de andra örterna skriver du bara något här om det finns något verkligt att säga.

## Minirecepten

Sidan slutar med 1–4 kort till recept i arkivet, i den ordning de står i `recept`. Först kommer minirecepten, sedan högst en större rätt.

Ett minirecept är ett vanligt recept i arkivet, men litet: en dressing, en vinägrett, en sås eller röra, ett smör, en olja, en kryddblandning, ett örtsalt, en sirap eller en dryck. Det har få ingredienser och tar kort tid. Varje ört har 1–3 minirecept, och tre är ett tak, inte ett mål.

Minirecepten delas mellan örterna. Salsa verde kan stå på persilja, basilika och mynta, och en sirap på citronmeliss, citronverbena och lavendel. Föreslå hellre ett recept som flera örter kan dela än ett nytt för varje ört.

1. Läs `docs/orter/minirecept.md` om den finns. Den listar minirecepten som redan är föreslagna eller skrivna. Använd dem i första hand.
2. Sök i `src/recept/` efter recept som redan använder örten färsk, på ingrediensraderna (`- name:`). Se upp för:
   - torkat, malet och frön, som torkad timjan, malen koriander och dillfrö
   - örter med samma ord i namnet, som basilika i thaibasilika och gräslök i kinesisk gräslök
   - selleri som betyder stjälkarna

   Bland recepten som redan passar som minirecept finns 51-pesto, 139-ortsmor, 52-ortsmor, 26-labneh och 138-vit-sas. Kontrollera att örten finns i receptet innan du använder det.
3. I `recept` står bara recept som finns i `src/recept/`. Minirecept som inte är skrivna än står inte där, utan under "Minirecept att skriva".
4. `raddaEnRest` får inte vara samma sak som ett av korten. Är ett kort en dressing, låt resten bli något annat.

## Så lämnar du

1. **Filen**, hel, i ett kodblock från första till sista `---`, utan mallens kommentarer.
2. **Minirecept att skriva**, en rad per recept:
   `Titel | typ av recept | örter som kan dela det (slugs) | en mening om vad det är`
   Skriv "Inga" om alla minirecept redan finns.
3. **Att kontrollera**: detaljer du inte är säker på, och tabellvärden du skulle ändra, med skälet.

## Innan du lämnar

- Alla obligatoriska fält är ifyllda, och värdena finns i listorna ovan.
- typ, smak, hitta och sasong är tabellens.
- Texterna är tillsammans ungefär 200 ord.
- Inga tankstreck, inga semikolon, inga säljord, inga hälsopåståenden.
- Slugs i `bytMot` finns i tabellen, och tvillingen står först.
- Recepten i `recept` finns i `src/recept/`.

## Exempel på tonen

En pastasort, `src/pasta/culurgiones.md`. Lägg märke till längden, och att varje fält säger något specifikt.

```markdown
---
namn: Culurgiones
bildAlt: Culurgiones, fyllda pastaknyten med en flätad söm som ett veteax
kategori: fylld
yta: slät
koktid: [4, 6]
saser: [tomater, ost, smör]
deg: färsk
grundrecept: ""
region: Sardinien
alias: []

intro: Fyllda knyten med en flätad söm längs ovansidan, som ett veteax. Tjocka och sega i sömmen, mjuka och mjöliga i mitten.

namnet: Från Ogliastra på östra Sardinien, där de har skyddad ursprungsbeteckning. Sömmen kallas sa spighitta, det lilla axet, och var ett sätt att be om en god skörd.

funktion: Sömmen nyps ihop i en tät fläta, så den blir både tät och tjock nog att hålla en fyllning av potatis, pecorino och mynta. Potatis och torr ost är tyngre än ricotta, och degen behöver bära vikten.

passarTill: Färsk tomatsås och riven pecorino, eller smör och salvia. Fyllningen har redan mynta, så resten ska helst hålla sig ur vägen.

bytMot: [ravioli, agnolotti-del-plin]

braAttVeta: Räkna med färre per person än ravioli, fyllningen är potatis och mättar som potatis. Lägg upp dem med sömmen uppåt, det är det enda de ber om.

raddaEnRest: En kruka mynta som börjat ge upp i fönstret och en halv citron. Bryn smör tills det luktar nötter, släng i myntan och lite rivet citronskal, och vänd ner pastan. Myntan hade ändå inte klarat vintern.
---
```
