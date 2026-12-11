# The Human Code

**How demography shapes the health, wealth and power of nations.**

An interactive data storytelling dashboard built with Python (Flask) and Apache ECharts.
It follows a single question across more than 200 countries, from 1950 to 2100, and tests each link
of the story with panel data econometric models.

![Dashboard cover](docs/img/01_cover.jpg)

---

## Contents

- [About the project](#about-the-project)
- [Preview](#preview)
- [The story in five chapters](#the-story-in-five-chapters)
- [Econometric methodology](#econometric-methodology)
- [Results](#results)
- [Installation](#installation)
- [Usage](#usage)
- [Rebuilding the data](#rebuilding-the-data)
- [Project structure](#project-structure)
- [Data sources](#data-sources)
- [License](#license)
- [Author](#author)

---

## About the project

The world grew from 2.5 billion people in 1950 to 8.2 billion today, and the UN projects a peak of about
10.3 billion around 2083. Over the same period, the number of children per woman fell from 4.7 to 2.2
and life expectancy rose from 46 to 73 years. In 1950, one person in fourteen lived in Sub-Saharan Africa;
by 2100, it will be one in three.

This dashboard explores the consequences of that shift: how population structure and its changes relate
to a country's health, economy and power (armed forces, scientific output).

**Work done**

- **Data collection**: demographic, health, economic and military indicators from open international
  databases (World Bank, United Nations, WHO, Eurostat).
- **Data preparation**: cleaning, merging sources by country (ISO3 code) and year, handling missing values,
  harmonizing indicators.
- **Analysis**: trends over time, cross-country comparisons, correlations.
- **Modeling**: fixed-effects panel models, each tested across 7 specifications.
- **Visualization**: a web app in six parts, with animated maps, a regional bar race, population pyramids,
  scatter plots with timelines and a final country profile. Available in French, English and Arabic.

---

## Preview

| | |
|---|---|
| ![Regional race](docs/img/02_regional_race.jpg) **0.2** Population by region and centre of gravity of the No. 1 region (1950–2100) | ![Health and longevity](docs/img/03_health_longevity_model.jpg) **1.1** Health spending and life expectancy, with the econometric model |
| ![Survival and fertility](docs/img/04_survival_fertility.jpg) **1.5–1.6** Infant mortality, education and fertility | ![Pyramids](docs/img/05_pyramids.jpg) **2.1** Population pyramids compared: France and Niger |
| ![Power staircase](docs/img/06_power_staircase.jpg) **3.3** Population aged 15–64, armed forces and science | ![Causal chain](docs/img/07_causal_chain.jpg) **4.1** The causal chain, link by link |
| ![Lab](docs/img/08_lab.jpg) **4.2** The lab: build your own model | ![Country profile](docs/img/09_country_profile.jpg) **5.1** Country profile: from health to power |

---

## The story in five chapters

| Part | Question | Figures |
|---|---|---|
| **00 Prologue** | Where does the world stand? | Key figures · animated map of 13 indicators (1960–2050) · regional bar race and population centre of gravity (1950–2100) |
| **01 Origin and survival** | Is health an investment? | Health / longevity bubbles · epidemiological transition · mortality by age and cause · causes of death (WHO) · infant mortality → fertility · education → fertility |
| **02 The price of time** | Who will pay for longevity? | Animated pyramids compared · dependency ratio · the "great crossover" (more people 65+ than aged 0–14) · silver economy · long-term care in Europe |
| **03 Power** | How does demography become power? | Demographic dividend curves · golden window (UN definition) · population / armed forces / science "staircase" · army and science elasticities · animated migration map |
| **04 Lab** | Does the story hold up against the data? | Annotated causal chain · model builder · robustness · partial regression · residuals |
| **05 Synthesis** | Where does a country stand? | Country profile on 12 indicators, as percentiles among all countries |

The "Followed country / compared with" selector in the top bar updates every figure.

---

## Econometric methodology

Each link of the story is estimated on a country × year panel:

```
y(i,t) = β · x(i,t) + γ · controls(i,t) + α_i + ε(i,t)
```

- **Estimator**: within (fixed effects), implemented with NumPy and SciPy (`core/econometrics.py`).
- **Standard errors**: clustered by country (CR1).
- **Controls**: log GDP per capita ("at equal wealth") and urbanization rate, depending on the model.
- **5-year periods**: averages per period to smooth annual noise and give slow effects time to show.

**Robustness test.** Each model is re-estimated under 7 specifications: pooled OLS, year fixed effects,
country fixed effects, two-way fixed effects, country fixed effects on 5-year periods, two-way fixed effects
on 5-year periods, and country fixed effects with a 5-year lag. The verdict counts the specifications in which
the coefficient keeps the same sign with p < 0.10:

- **Robust**: at least 5 out of 7, and none with the opposite sign;
- **Moderate**: at least 3 out of 7;
- **Fragile**: fewer than 3.

The dashboard shows every result, including those that do not survive two-way fixed effects.

---

## Results

| Link tested | β | Reading | Obs. | Countries | Period | Fixed effects | Verdict |
|---|---|---|---|---|---|---|---|
| Health spending (% of GDP) → life expectancy | 0.19 | +1 pt of GDP ≈ +0.19 years of life | 922 | 186 | 2000–2022 | country, 5-yr | Robust (5/7) |
| log infant mortality → fertility | 0.58 | halving infant mortality ≈ −0.4 children per woman | 1,297 | 187 | 1960–2023 | country, 5-yr | Robust (5/7) |
| Higher education spending (% of GDP) → fertility | −0.14 | +1 pt of GDP ≈ −0.14 children per woman | 867 | 172 | 1990–2023 | country, 5-yr | Moderate (3/7) |
| Demographic dividend → GDP per capita growth | 0.77 | +1 pt gap between working-age and total population growth ≈ +0.77 pt of growth | 1,359 | 198 | 1990–2023 | country, 5-yr | Fragile (1/7) |
| Share aged 65+ → long-term care spending (Europe) | 0.026 | +1 pt of seniors ≈ +0.026 pt of GDP | 287 | 33 | 2014–2022 | country | Fragile (2/7) |
| log population 20–44 → log scientific publications | ≈ 1.00 | elasticity, given GDP and R&D effort | 1,979 | 143 | 2000–2022 | year | Robust (7/7) |
| log population 20–44 → log armed forces | 0.99 | +10% young adults ≈ +10% soldiers | 4,859 | 168 | 1990–2020 | year | Robust (6/7) |

**Key takeaway**: child survival triggers the demographic transition, and the size of an army follows the number
of young adults almost mechanically. Growth and the cost of ageing, however, depend mostly on policy choices:
demography opens possibilities, it does not decide on its own.

---

## Installation

Requirements: Python 3.10 or later.

```bash
git clone https://github.com/MeriemDataSc/the-human-code.git
cd the-human-code
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
python app.py
```

Startup takes about 30 seconds (loading tables and estimating the models). Then open http://127.0.0.1:5000.
To use another port: `PORT=8000 python app.py`.

The interface opens in English. Use the globe icon in the top bar to switch to French or Arabic,
or open `/?lang=fr` or `/?lang=ar` directly.

---

## Usage

- **Navigation**: ← → arrow keys, or the arrows at the bottom of the screen. Each part opens on a title screen,
  then the figures run slide by slide.
- **Top bar**: appears when the mouse moves near the top of the screen (chapters, followed / compared country, language).
- **Timelines**: the ▶ button plays the years on maps, bubble charts and pyramids.
- **Models**: the "β Econometric model" button shows, under a figure, the model result and its robustness.
- **Lab**: pick a story model or build your own (dependent variable, controls, fixed effects, lags, period).
- **Languages**: English, French, Arabic (right-to-left). Direct access: `/?lang=fr` or `/?lang=ar`.

---

## Rebuilding the data

The tables in `data/processed/` are already built. To regenerate them from the raw files in `data/raw/`
(about 30 seconds):

```bash
python scripts/build_data.py
```

Optional: add indicators from the World Bank API (female school enrollment, female labor force participation,
military spending), then rebuild.

```bash
python scripts/fetch_wb_extra.py
python scripts/build_data.py
```

---

## Project structure

```
the-human-code/
├── app.py                    Flask routes and JSON API
├── core/
│   ├── data.py               table loading, indicator metadata, story models
│   └── econometrics.py       OLS, fixed effects, clustered standard errors, FWL (NumPy + SciPy)
├── scripts/
│   ├── build_data.py         raw files → harmonized tables (ISO3 × year)
│   └── fetch_wb_extra.py     additional indicators (World Bank API)
├── templates/index.html      single page: cover, prologue, four chapters, synthesis
├── static/
│   ├── js/app.js             charts and navigation (Apache ECharts)
│   ├── js/i18n.js            FR / EN / AR translations
│   ├── css/style.css         layout
│   ├── geo/world.geo.json    base map
│   └── vendor/               Apache ECharts (bundled, no CDN dependency)
├── data/
│   ├── raw/                  source files
│   └── processed/            generated tables
└── docs/img/                 screenshots
```

Source file names in `data/raw/` and code comments are in French: the build script reads the files by name.

---

## Data sources

- **World Bank**: World Development Indicators; Population Estimates & Projections.
- **United Nations**: World Population Prospects 2024 (via Our World in Data).
- **WHO**: Global Health Estimates 2023 (deaths by cause, age and sex).
- **Eurostat**: long-term care spending, share of people aged 65+ in Europe.
- **Base map**: world.geo.json (public domain).

Fonts (IBM Plex, Source Serif) are loaded from Google Fonts; offline, the page falls back to substitute fonts.

---

## License

Code released under the MIT license (see `LICENSE`). The data remain subject to the terms of their producers.
The Aix-Marseille University logo is not covered by this license. Apache ECharts is distributed under the Apache 2.0 license.

---

## Author

**Meriem Arour**, Master's student in Econometrics and Data Science, Aix-Marseille University

[LinkedIn](https://www.linkedin.com/in/meriem-arour) · [GitHub](https://github.com/MeriemDataSc)
