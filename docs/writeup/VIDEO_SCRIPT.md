# FullBowl: video script (target 2:50, hard limit 3:00)

Record at 1920×1080 on the live demo (https://fullbowl-xi.vercel.app), Chrome zoom 110%. Phone shots use Chrome
device mode, iPhone 14 (390×844). Narration is 341 words, about 2:25 at 140 words a minute, leaving room for pauses. Show every number on
screen while it is spoken. Payments are Stripe **test mode**: use card 4242 4242 4242 4242, any future date, any CVC.

Before recording:
- Reset nothing on production.
- Open a fresh incognito window, so the visitor starts at the feed with no prior state.
- Pick one high-risk pet from the top of the feed and use it in every scene; below it is called **the pet**.
- Have one clear and one dark photo of any pet ready on the desktop for the Studio scene.

| # | Time | Screen | Narration |
|---|---|---|---|
| 1 | 0:00–0:08 | Feed, top of page. Slow scroll over the first row of cards with their risk labels. | "These are the rescue pets on PetFinder.my most likely to wait more than a hundred days for a home." |
| 2 | 0:08–0:18 | Click the pet. The pet page shows the long-stay probability, the care goal and its breakdown. | "FullBowl predicts that wait from the listing and the photo, and turns it into a care goal: food for the expected days, plus the vaccines it still needs." |
| 3 | 0:18–0:30 | Give RM 20, then Stripe test checkout and pay. The Thanks page reads "a sponsor matched RM 20". Back on the pet page, the raised amount has gone up. | "A donor gives twenty ringgit. A sponsor's pool matches it, and the money is held for seven days, then paid to the rescuer. That is the whole loop: predict, cost, fund." |
| 4 | 0:30–0:45 | "Preview a listing": set a 3-year-old dog, not vaccinated; the long-wait chance updates live. Add the dark photo: its appeal percentile appears, next to the estimate without a photo. | "Rescuers can check a listing before posting: the chance of a long wait, the care goal, and how much their photo helps or hurts." |
| 5 | 0:45–1:00 | Pawtrait Studio: drop both photos. The ranks appear ("better than 81%" vs "better than 23%"), then the crop suggestion and the share card. | "Pawtrait Studio ranks photos with a vision model that runs entirely on the phone. The photo never leaves it, and when two photos clearly differ, it picks the better one seven times in ten." |
| 6 | 1:00–1:15 | Missions: create a share link, then open it in a second (normal) window. The landing page loads. Back in Missions, refresh: the link's Credited column reads 1. | "Anyone can share a pet. When a real person opens the link, the sponsor pays a twenty-sen bounty to the pet's rescuer, never to the sharer." |
| 7 | 1:15–1:30 | Models page, section 3: the red-team result. Then a terminal running `curl -X POST …/api/share`, which answers 403. | "Bots would drain that money, so every visit goes through page-fetch rules, a bot model trained on four million real server requests, caps and BotID. Our own scripted attacks: six of seven stopped, and every human got through." |
| 8 | 1:30–1:50 | Models page, section 1: the ladder table, then the reliability table (predicted vs observed by decile). | "The adoption model was validated by rescuer, so no rescuer's pets are in both training and testing. Photos lift it from 0.36 to 0.42 QWK, and its probabilities are calibrated to within one percentage point." |
| 9 | 1:50–2:05 | Models page, section 2: the appeal-quintile bars (42% vs 13%). | "And photo appeal matters for adoption itself: in a separate dataset, 42 percent of the least appealing photos waited over a hundred days, against 13 percent of the best. That holds within the same rescuer." |
| 10 | 2:05–2:25 | For rescuers: the checklist, then "Where the money is" (held, releasable, paid), then the dashboard ledger. | "Rescuers get verified before any payout, and anyone can see where every ringgit is: held, releasable or paid." |
| 11 | 2:25–2:42 | Models page, section 7: the cost table. Highlight the 10,000-user row. | "It costs 164 ringgit a month to run, plus under four per thousand users, because the models run in the browser. At ten thousand users, every ringgit of servers moves fifteen to pets, and PetFinder.my's share covers the servers on its own." |
| 12 | 2:42–2:50 | Logo, with the links: demo, GitHub, Kaggle notebook. | "FullBowl. Every number is reproducible from the public notebook. Help the pets nobody is looking at." |

Checks after editing:
- The length is under 3:00. Captions are burned in; judges often watch muted.
- Each number spoken matches the screen and `docs/writeup/WRITEUP.md`. Run `python tools/check_writeup.py` for the writeup side.
- The test-mode banner from Stripe is visible in scene 3 (honest about simulated payments).
- No personal data, keys or the admin key are visible anywhere: blur browser autofill and any terminal history.
