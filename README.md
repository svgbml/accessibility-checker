# Toegankelijkheidscontrole

Controleert webapps op toegankelijkheid in een echte browser: contrast in lichte en donkere modus, bediening met het toetsenbord, namen voor schermlezers en smalle schermen. Het resultaat is één rapport in het Nederlands en Engels, met per probleem wat er mis is, wie er last van heeft en hoe je het oplost.

*English: checks web apps for accessibility problems in a real browser: contrast in light and dark mode, keyboard use, names for screen readers and narrow screens. Gives one report in Dutch and English. Runs as a GitHub Action or by hand with Node.js. `node check.js --help` lists the options.*

**[Bekijk het rapport over al mijn apps](https://svgbml.github.io/accessibility-checker/)**. Het wordt elke maandag vernieuwd.

![Het rapport met een tabel van alle apps](docs/overview.png)

## Wat er wordt gecontroleerd

| Controle | Hoe |
| --- | --- |
| Regels van [WCAG 2.2](https://www.w3.org/TR/WCAG22/), niveau A en AA | met [axe-core](https://github.com/dequelabs/axe-core) 4.14.1 |
| Zie je waar je bent met de Tab-toets? | drukt op Tab en vergelijkt bij elke stap het scherm met en zonder focus |
| Zit het actieve onderdeel ergens achter, of loopt Tab door achter een venster? | kijkt bij elke stap wat er bovenop ligt, heen en terug |
| Blijft de Tab-toets ergens vastzitten? | drukt door tot de hele pagina rond is, hoogstens 120 stappen |
| Kan iets alleen met de muis? | zoekt klikbare onderdelen die Tab overslaat |
| Past de pagina op 320 pixels breed? | opent de pagina op die breedte |
| Stopt beweging als iemand die heeft uitgezet? | opent de pagina met "minder beweging" aan |

Het rapport heeft drie groepen: *Herstellen* (in strijd met WCAG), *Zelf bekijken* (het programma kan het niet zeker weten) en *Tips*.

## Wat het niet ziet

- Een automatische controle vindt een deel van de problemen. De makers van axe-core noemen [gemiddeld 57%](https://github.com/dequelabs/axe-core#readme). Een lege lijst betekent dus niet dat een app volledig toegankelijk is.
- Of een tekst duidelijk is, een beschrijving klopt en een schermlezer prettig werkt, moet een mens beoordelen.
- Alleen de schermen die je opgeeft worden bekeken. Vensters die pas na een klik verschijnen, hebben een eigen scherm in de lijst nodig.
- Donkere modus wordt alleen gezien als de app de instelling van het systeem volgt.
- De controle draait in Chrome, Chromium of Edge. Firefox en Safari kunnen zich anders gedragen.

## Zelf draaien

Nodig: Node.js 22 of nieuwer, en Chrome, Chromium of Edge.

```
node check.js pad/naar/app.html
node check.js pad/naar/project
node check.js https://voorbeeld.nl/
node check.js --portal https://svgbml.github.io/tools.json
```

Een pagina van je eigen computer krijgt tijdens de controle geen internet. De exitcode is 0 (niets ernstigs), 1 (iets om te herstellen) of 2 (niet alles kon worden gecontroleerd).

## In een repository

Zet dit in `.github/workflows/accessibility.yml`:

```yaml
name: Accessibility
on:
  push:
    branches: [main]
  pull_request:
permissions:
  contents: read
jobs:
  accessibility:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@v7
      - uses: svgbml/accessibility-checker@v1
      - uses: actions/upload-artifact@v7
        if: always()
        with: { name: accessibility-report, path: accessibility-report.html }
```

De Action geeft een rood kruis bij een ernstig probleem. Met `fail-on: never` krijg je alleen het rapport.

Heeft de app al een `screenshots.json` voor [README-screenshots](https://github.com/svgbml/readme-screenshots), dan bekijkt de controle dezelfde schermen. Anders maak je `accessibility.json`:

```json
{
  "build": "node build.js",
  "page": "dist/Mijn-App.html",
  "views": [
    { "name": "start", "steps": [] },
    { "name": "resultaat", "steps": [{ "click": "#example" }] }
  ]
}
```

De stappen zijn dezelfde als bij README-screenshots, plus `clickText` (klik op de knop met deze tekst) en `skip` (hetzelfde, maar geen fout als de knop er niet is). Zonder lijst wordt het beginscherm bekeken, en het scherm achter een knop met `id="example"`.

## Updates

Repositories die `@v1` gebruiken, krijgen een nieuwe versie vanzelf. Het rapport op de website is altijd van de nieuwste versie. Draai je het op je eigen computer, dan werk je bij met `git pull`.

## Voor ontwikkelaars

JavaScript, omdat axe-core en de browser dat ook spreken. Er is niets te installeren: axe-core en het lettertype zitten in `vendor/`.

```
node --test
```

`test-pages/faults.html` bevat elke fout één keer met opzet, `clean.html` lijkt erop maar is goed. De tests controleren ook het rapport zelf op toegankelijkheid. Een nieuwe versie uitbrengen: `git push origin main:v1`.

## Licenties

axe-core is van Deque Systems ([MPL-2.0](vendor/LICENSE)). Het lettertype is Atkinson Hyperlegible Next van het Braille Institute ([OFL](vendor/font-LICENSE.txt)).
