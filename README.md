# Princ Bajaja – Hodina do svítání

Filmová plošinovka v prohlížeči podle pohádky Boženy Němcové o princi Bajajovi.
Hra je vlastní: levely, grafika, zvuky i kód vznikly nově, z žádné existující hry se nic nepřebírá.

Princ Bajaja sestupuje do dračího hradu a má hodinu na to, aby osvobodil princeznu.
Čeká ho 10 úrovní: hradní sklepení, vězení, studny, zbrojnice, zámecké zahrady, věž,
katakomby, rytířský sál, dračí sluje a nakonec tříhlavý drak.

## Ovládání

| Klávesa | Akce |
| --- | --- |
| ← → | běh (v souboji krok vpřed/vzad) |
| ↑ | výskok, výšvih na římsu, vstup do otevřených dveří (v souboji kryt) |
| ↑ + směr | skok vpřed (z rozběhu delší) |
| ↓ | přikrčení, sebrání předmětu, slezení z okraje (v souboji schová meč) |
| Shift / mezerník | opatrný krok, chycení římsy ve skoku, úder mečem |
| Esc · R · M | pauza · znovu úroveň · zvuk |

Na dotykových zařízeních se zobrazí tlačítka.

## Vývoj

```bash
npm install
npm run dev            # vývojový server
npm run build          # produkční sestavení do dist/
npm run check-levels   # ověří, že jsou všechny úrovně průchozí
```

Ladění: `?uroven=5` v adrese spustí rovnou pátou úroveň. V konzoli je `bajaja.sim(['right','up'], 30)`,
které odsimuluje 30 snímků se stisknutými klávesami.

Úrovně jsou v `src/levels.ts` jako textové mapy (legenda je v hlavičce souboru).
