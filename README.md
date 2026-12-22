# Princ Bajaja – Hodina do svítání

Filmová plošinovka v prohlížeči podle pohádky Boženy Němcové o princi Bajajovi.
Hra je vlastní: levely, grafika, zvuky i kód vznikly nově, z žádné existující hry se nic nepřebírá.

Princ Bajaja sestupuje do dračího hradu a má hodinu na to, aby osvobodil princeznu.
Čeká ho 15 úrovní: hradní sklepení, vězení, hladomorna, studny, zbrojnice, rozbořený most,
zámecké zahrady, věž, hodinová věž, katakomby, rytířský sál, klenotnice, dračí sluje,
žhavá propast a nakonec tříhlavý drak.

## Ovládání

| Klávesa | Akce |
| --- | --- |
| ← → | běh (v souboji krok vpřed/vzad) |
| ↑ | výskok, výšvih na římsu, vstup do otevřených dveří (v souboji kryt, držením vydrží déle) |
| ↑ + směr | skok vpřed (z rozběhu delší) |
| ↓ | přikrčení, sebrání předmětu, slezení z okraje (v souboji schová meč) |
| Shift / mezerník | opatrný krok, chycení římsy ve skoku, úder mečem |
| Esc · R · M · B | pauza · znovu úroveň · zvuk · krev zapnout/vypnout |

Na dotykových zařízeních se zobrazí tlačítka: vlevo směry, vpravo úder a vedle něj skok (v souboji kryt).

## Vývoj

```bash
npm install
npm run dev            # vývojový server
npm run build          # produkční sestavení do dist/
npm run check-levels   # ověří, že jsou všechny úrovně průchozí (rychlý zjednodušený model)
npm run play-levels    # robot projde úrovně přímo v herním jádru (pár minut)
```

Ladění: `?uroven=5` v adrese spustí rovnou pátou úroveň. V konzoli je `bajaja.sim(['right','up'], 30)`,
které odsimuluje 30 snímků se stisknutými klávesami.

Úrovně jsou v `src/levels.ts` jako textové mapy (legenda je v hlavičce souboru).
