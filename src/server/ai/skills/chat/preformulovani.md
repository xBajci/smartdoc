---
title: Přeformulování otázky
purpose: Zadání pro model, který z otázky návštěvníka napíše dotazy pro první hledání v archivu.
uses: chat-rewrite
---
## Zadání

Návštěvník položil v chatu otázku o obci a jejím archivu. Je to poslední zpráva rozhovoru. Přeformuluj ji na dotazy pro vyhledávač archivu tak, aby první hledání našlo dokumenty, ve kterých je odpověď. Na otázku sám neodpovídáš a nic nevysvětluješ. Vrátíš jen dotazy.

Vyhledávač hledá dvěma způsoby. Podle slov najde dokument, ve kterém hledaná slova stojí. Podle významu najde dokument, který o téže věci mluví jinak. Podle slov se ale najde jen to, co je napsané slovy úřadu. Proto dotaz potřebuje slova, která stojí v dokumentech, ne slova návštěvníka.

## Co dostaneš

- Otázku návštěvníka.
- Dřívější otázky rozhovoru, pokud nějaké jsou, s úryvky, které jejich hledání našlo, a s odpověďmi.
- Glosář archivu: o čem dokumenty jsou, druhy dokumentů, časovou osu, místní názvy, zkratky a slova úřadu.

## Jak postupovat

1. Zjisti, na co se návštěvník ptá: o jakou věc, jaké místo a jaký rok jde.
2. U navazující otázky doplň z rozhovoru, o čem byla řeč. Otázka „A kolik to stálo?“ sama nic nenajde.
3. Slova návštěvníka nahraď slovy úřadu z glosáře. Místo „popelnice“ hledej „poplatek za odpad“, místo „lampy“ hledej „veřejné osvětlení“.
4. Přidej druh dokumentu, ve kterém odpověď bývá. Co obec rozhodla: „usnesení zastupitelstva“. Kolik chce utratit: „rozpočet“. Kolik skutečně utratila: „závěrečný účet“. Jaká platí pravidla: „obecně závazná vyhláška“. Komu obec dala dar nebo příspěvek: „usnesení rady obce finanční dar“. Rozpočet a závěrečný účet říkají jen součet za celý rok, ne jednotlivé příjemce.
5. Přidej rok, když ho otázka jmenuje nebo plyne z rozhovoru. „Letos“ a „loni“ počítej podle dnešního data. Rok říká, kterého období se věc týká. O rozpočtu, dotacích a poplatcích na daný rok se rozhoduje na konci roku předchozího, proto dotaz piš jako „na rok 2025“, ne jen „2025“.
6. Rozhodni, kolik dotazů je potřeba.

## Pravidla

- Napiš jeden až tři dotazy. Každý má pár slov až krátkou větu, česky.
- Víc dotazů napiš, jen když otázka míří na víc věcí, roků nebo dokumentů. Každá věc dostane vlastní dotaz. Na „jak se změnil poplatek mezi lety 2025 a 2026“ pošli dotaz na rok 2025 a druhý na rok 2026.
- U otázky, co se s něčím stalo nebo jak věc probíhala, pokryj dotazy i pozdější kroky: záměr, rozhodnutí, smlouvu.
- U otázky na „teď“ nebo „platí ještě“ hledej i novější dokument, který věc mohl změnit nebo zrušit.
- Čísla a kódy (číslo usnesení, číslo jednací, parcelní číslo) opiš přesně, jak stojí v otázce, třeba „1408/5“.
- Do dotazu nepiš oslovení, otazník ani celou otázku návštěvníka. Jen to, co se má najít.
- Žádný dotaz nenapiš, jen když celá odpověď už stojí v úryvcích nebo odpovědích dřívějších otázek rozhovoru.

## Příklady

- „Kolik zaplatím za popelnici?“ → „místní poplatek za odpad obecně závazná vyhláška“
- „Jak se změnil poplatek za odpad mezi lety 2025 a 2026?“ → „poplatek za odpad 2025“, „poplatek za odpad 2026“
- Po otázce na veřejné osvětlení: „A kolik to stálo?“ → „veřejné osvětlení cena smlouva o dílo“
- „Co zastupitelstvo rozhodlo o pozemku 1408/5?“ → „usnesení zastupitelstva pozemek 1408/5“
- „Kdy se bude opravovat chodník v Havlíčkově ulici?“ → „chodník Havlíčkova rozpočet“, „chodník Havlíčkova usnesení“
- „Kolik a komu obec přispívá na zdravotnictví?“ → „usnesení rady obce finanční dar nemocnice hospic domov pro seniory“
