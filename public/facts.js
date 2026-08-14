// A football fact a day. No network call — the list ships with the app, and the
// day picks the entry, so everyone in the group sees the same one on the same day.
//
// Adding more is a one-line job: append a string. Everything downstream reads
// FACTS.length, so nothing else needs touching.
//
// Every entry here is meant to be true. Where the usual account is traditional
// rather than documented, the wording says so ("generally credited", "the story
// goes"). Please keep that rule if you add to it — a fact that gets forwarded to
// a WhatsApp group should be one you would defend.

export const FACTS = [
  /* ── Laws of the game, and how they got that way ─────────────────────── */
  'A pitch has no single legal size. The Laws allow anything from 90 to 120 metres long and 45 to 90 metres wide, which is why grounds genuinely differ.',
  'The offside law once required three defenders between the attacker and the goal. Dropping it to two in 1925 caused goals to jump sharply almost overnight.',
  'Until 1912 a goalkeeper could handle the ball anywhere in his own half. The law was changed to confine handling to the penalty area.',
  'The back-pass rule arrived in 1992. Until then a defender could roll the ball to the keeper to pick up, and teams ran the clock down doing exactly that.',
  'The penalty kick was added to the laws in 1891 and was controversial — some clubs felt it insulted gentlemen to assume they would foul deliberately.',
  'A crossbar became compulsory in 1875, replacing a length of tape strung between the posts.',
  'Corner kicks entered the laws in 1872.',
  'The six-second limit on a goalkeeper holding the ball replaced an older rule that counted steps instead.',
  'A goal can be scored directly from a corner kick. It has its own name in English — an olimpico — borrowed from South American usage.',
  'You cannot be offside directly from a throw-in, a corner or a goal kick.',
  'You cannot be offside in your own half.',
  'Being in an offside position is not an offence by itself. The offence is becoming involved in active play from there.',
  'A throw-in must be taken with both feet on or behind the touchline and the ball delivered from behind and over the head.',
  'You cannot score directly from a throw-in. If it goes straight in, the other side gets a goal kick.',
  'An indirect free kick needs a second touch before a goal counts, which is why referees hold an arm up until the ball is played again.',
  'The drop ball was changed in 2019 so it is given to one team rather than contested, ending the ritual of kicking it back to the opposition.',
  'Substitutes must enter at the halfway line and only when the referee signals.',
  'A goalkeeper may be substituted for an outfield player at any stoppage, provided the referee is told.',
  'The halfway line exists for the kick-off law: opponents must stay in their own half until the ball is played.',
  'Since 2016 the ball at kick-off may be played in any direction, ending the old convention of nudging it forwards to a second player.',
  'The penalty spot is twelve yards from the goal line, which is where "the twelve-yard spot" comes from.',
  'The arc outside the penalty area exists solely to keep other players ten yards from the ball at a penalty.',
  'The centre circle has a ten-yard radius for the same reason — it marks the distance opponents must keep at kick-off.',
  'A player may be booked for removing their shirt in celebration. It was added to the laws in 2004.',
  'The referee is the sole timekeeper and may play as much added time as they judge lost.',
  'A match can be won without the ball ever entering play from a kick-off if the referee awards a goal for other reasons, but in practice every goal follows a restart.',
  'Goal kicks changed in 2019 so the ball is in play immediately, rather than having to leave the penalty area first.',
  'Two players from the same team being sent off does not end a match, but a team dropping below seven players does.',
  'The laws are maintained by IFAB, a body older than FIFA, in which the four British associations hold half the votes between them.',
  'A handball is judged partly by whether the arm has made the body unnaturally bigger, which is why the same contact can be given differently.',

  /* ── Cards, referees and officiating ──────────────────────────────────── */
  'Red and yellow cards were introduced at the 1970 World Cup. Referee Ken Aston thought of them at a traffic light after confusion over bookings at the 1966 tournament.',
  'Referees are generally credited with first using a whistle in the late 1870s. Before that they waved a handkerchief or simply shouted.',
  'The referee was originally off the pitch entirely. Captains settled disputes between themselves and only referred to him when they could not agree, which is where the word comes from.',
  'Linesmen became assistant referees in 1996, a change of title meant to reflect that they advise rather than simply flag.',
  'The fourth official was introduced in the 1990s, largely to manage substitutions and the technical area.',
  'Goal-line technology was used at a World Cup for the first time in 2014; VAR followed in 2018.',
  'VAR may only intervene on four kinds of decision: goals, penalties, direct red cards, and cases of mistaken identity.',
  'A yellow card shown to a player already booked produces a red, but the referee shows both cards in sequence rather than going straight to red.',
  'A referee may change a decision as long as play has not restarted.',
  'Assistant referees are trained to judge offside at the moment the ball is played, not the moment it arrives — a distinction that causes most of the arguments.',

  /* ── The World Cup ────────────────────────────────────────────────────── */
  'Brazil are the only nation to have appeared at every men\'s World Cup.',
  'The first World Cup, in 1930, was played entirely in Uruguay and only thirteen teams entered.',
  'Substitutes were not allowed at the World Cup until 1970. Before then an injured player either carried on or his team played a man short.',
  'The 1950 World Cup had no final. It was decided by a final group, and the deciding match happened to be Uruguay against Brazil at the Maracanã.',
  'That 1950 deciding match drew an official crowd near 173,850 — the largest ever recorded at a football match, and by most estimates an undercount.',
  'Only eight nations have won the men\'s World Cup: Uruguay, Italy, Germany, Brazil, England, Argentina, France and Spain.',
  'The Jules Rimet trophy was given to Brazil permanently after their third win in 1970. The trophy used since 1974 is a different one.',
  'The Jules Rimet trophy was stolen in England in 1966 and found a week later by a dog named Pickles, wrapped in newspaper under a hedge.',
  'The fastest goal in World Cup history came after about 11 seconds, scored by Hakan Şükür for Turkey against South Korea in 2002.',
  'Penalty shootouts were adopted by FIFA in 1970. The first at a World Cup settled the 1982 semi-final between West Germany and France.',
  'The 1930 World Cup final was played with a different ball in each half, one supplied by each finalist, after the two sides could not agree.',
  'No host nation has ever been eliminated at the group stage of a men\'s World Cup until relatively recently in the tournament\'s history — it remained unheard of for decades.',
  'The 1942 and 1946 World Cups were never held because of the Second World War.',
  'Uruguay hosted and won the first tournament in 1930, and their shirt still carries four stars — two for World Cups and two for Olympic titles they count as world championships.',
  'The World Cup was played with sixteen teams for decades, grew to twenty-four in 1982, and to thirty-two in 1998.',
  'Just Fontaine scored thirteen goals at the 1958 World Cup, a single-tournament record that has stood since.',
  'Pelé remains the youngest player to score in a World Cup final, aged seventeen in 1958.',
  'The first World Cup final broadcast live on television was in 1954.',
  'Goal difference replaced goal average as the tiebreaker at the World Cup, a change that quietly rewarded attacking play.',
  'The women\'s World Cup began in 1991, sixty-one years after the men\'s.',
  'The United States and Germany were the first nations to win the women\'s World Cup more than once.',

  /* ── Records and remarkable results ───────────────────────────────────── */
  'The record international scoreline is Australia 31, American Samoa 0, in 2001. Archie Thompson scored 13 of them, itself a record for one player in an international.',
  'A Madagascan league match in 2002 finished 149–0 after one side deliberately scored own goals in protest at a refereeing decision.',
  'Arbroath beat Bon Accord 36–0 in 1885, still the record score in a senior British match.',
  'Rogério Ceni, a goalkeeper, scored more than 130 career goals from free kicks and penalties for São Paulo.',
  'The first £1 million transfer between British clubs was Trevor Francis, from Birmingham City to Nottingham Forest in 1979.',
  'Preston North End won the first English league title in 1888-89 without losing a match, earning the name "The Invincibles".',
  'Real Madrid won the first five European Cups, from 1956 to 1960.',
  'The 1960 European Cup final, Real Madrid 7 Eintracht Frankfurt 3, is still widely cited as the finest final ever played.',
  'Nottingham Forest won the European Cup twice, in 1979 and 1980, having been promoted to the top flight only two years before the first.',
  'Denmark won the 1992 European Championship after failing to qualify, called up late when Yugoslavia were excluded.',
  'Greece won Euro 2004 having entered as one of the longest shots in the tournament\'s history.',
  'Leicester City won the Premier League in 2015-16 after beginning the season as extreme outsiders.',
  'A goalkeeper has scored in competitive football many times, but almost always from a penalty, a free kick, or a last-minute corner they came up for.',
  'The record attendance for a women\'s club match was set at the Camp Nou in 2022, with more than 91,000 present.',

  /* ── Clubs, competitions and history ──────────────────────────────────── */
  'Sheffield FC, founded in 1857, is the oldest surviving football club in the world.',
  'The Football Association was founded in 1863 in a London pub, and the laws it agreed are the direct ancestor of today\'s.',
  'The first official international was Scotland against England in 1872. It finished goalless.',
  'The FA Cup, first played in 1871-72, is the oldest national football competition in the world.',
  'The Football League, founded in 1888, was the first league competition in football anywhere.',
  'Shirt numbers were first worn in England in 1928, by Arsenal and Chelsea on the same afternoon.',
  'Squad numbers, where a player keeps one number all season rather than taking it from the position, arrived in England in 1993.',
  'The European Cup began in 1955 and became the Champions League in 1992.',
  'Floodlit football was experimented with as early as 1878, long before it became routine.',
  'Substitutes were not allowed in the English league until 1965, and then only one, and only for injury.',
  'Three points for a win started in England in 1981 to discourage teams settling for draws. The World Cup adopted it in 1994.',
  'The Copa Libertadores is South America\'s equivalent of the Champions League and began in 1960.',
  'Football was played at the Olympic Games before the World Cup existed, which is why Uruguay count their Olympic titles as world championships.',
  'The Premier League was formed in 1992 when the First Division clubs broke away from the Football League.',
  'Goal nets, shin pads, the crossbar and the penalty kick were all absent from the original 1863 laws.',
  'Women\'s football drew enormous crowds in England around 1920, until the FA banned it from member grounds in 1921 — a ban not lifted for fifty years.',
  'Dick, Kerr Ladies drew a crowd of 53,000 at Goodison Park on Boxing Day 1920.',
  'The offside trap as a deliberate tactic is generally credited to Newcastle United defenders in the early 1920s, and it worked so well the law was changed.',
  'Catenaccio, the defensive system associated with Italian football, takes its name from the Italian for "door bolt".',
  'Total Football, the Dutch system of the 1970s, depended on players covering each other\'s positions so the shape stayed the same while the people in it changed.',
  'Tiki-taka describes a short-passing possession game, and the phrase was popularised by a Spanish commentator rather than by a coach.',
  'The word "derby" for a local match is generally traced to Derby in England, though the precise origin is disputed.',
  'A hat-trick is three goals by one player in a match. The term comes from cricket, where a bowler taking three wickets in three balls was rewarded with a hat.',
  'A brace means two goals. Like the hat-trick, the term is borrowed — in this case from hunting.',
  'A "nutmeg" is playing the ball through an opponent\'s legs. The origin of the word is genuinely uncertain, despite many confident explanations.',
  'The word "soccer" is English, not American. It comes from clipping "association" in association football, in the Oxford slang habit of adding "-er".',
  'Association football and rugby football separated in 1863 over whether running with the ball in hand should be allowed.',
  'The "Number 10" as shorthand for a creative playmaker comes from the days when numbers were assigned by position rather than to individuals.',
  'A "false nine" is a centre forward who drops deep, leaving defenders with nobody to mark and no obvious place to follow.',

  /* ── Equipment, ball and pitch ────────────────────────────────────────── */
  'A match ball must measure 68 to 70 centimetres around and weigh 410 to 450 grams at kick-off.',
  'Goal nets were the idea of Liverpool engineer John Alexander Brodie, patented in 1889. Before that, arguments about whether the ball had gone in were settled by shouting.',
  'Old leather balls absorbed water and grew heavier through a match, which is part of why heading them was so punishing.',
  'Shin pads were introduced by Sam Weller Widdowson in the 1870s, who cut down a pair of cricket pads and wore them outside his socks.',
  'Goalposts must be white, and their width and depth may not exceed 12 centimetres.',
  'The goal is eight yards wide and eight feet high, dimensions unchanged since the nineteenth century.',
  'Grass is not required. The Laws permit artificial surfaces, provided they are green and meet the required standards.',
  'The stripes on a pitch come from mowing in alternate directions, which bends the grass towards or away from you. They are not two kinds of grass.',
  'Goalkeepers have been required to wear a colour distinguishing them from everyone else on the pitch since 1909.',
  'Football boots originally had leather studs hammered in by hand, and players often did it themselves before a match.',
  'Screw-in studs, allowing boots to be adapted to the state of the pitch, were a genuine tactical advantage when they arrived.',
  'The modern black-and-white panelled ball was designed for visibility on black-and-white television.',
  'A goal frame must be anchored securely, and a match cannot continue with a broken crossbar unless it is repaired or replaced.',
  'Under the Laws, jewellery of any kind is forbidden, including taped-over rings.',

  /* ── Goalkeeping ──────────────────────────────────────────────────────── */
  'Goalkeepers were not mentioned in the original laws at all. Any player could handle the ball under the earliest codes.',
  'A goalkeeper cannot pick up a ball thrown in to them by a teammate, which is the throw-in half of the back-pass rule.',
  'A goalkeeper may handle a ball passed back with any part of the body other than the foot — a headed back-pass is legal.',
  'Goalkeepers may leave the penalty area freely; they simply cannot use their hands once outside it.',
  'The "sweeper keeper", a goalkeeper who plays high and behind the defence, became far more common once the back-pass rule forced keepers to be comfortable with the ball at their feet.',
  'A goalkeeper is allowed to score, and there is nothing in the laws preventing them from playing anywhere on the pitch.',
  'At a penalty, the goalkeeper must have at least part of one foot on or above the goal line when the kick is taken.',
  'Goalkeeper gloves with grip compounds only became standard equipment in the 1970s.',

  /* ── Small-sided and grassroots ───────────────────────────────────────── */
  'Futsal began in Uruguay around 1930, devised by Juan Carlos Ceriani so children could play on basketball courts.',
  'Futsal uses a smaller, heavier ball that bounces less, which forces close control and is why so many technical players credit it.',
  'Five-a-side rules vary enormously between leagues, which is why the first argument of the evening is usually about the rules.',
  'In most small-sided formats the goalkeeper cannot pick up a back-pass either, the same principle scaled down.',
  'Rush goalie, where the keeper joins the outfield play, is a playground convention rather than anything in the laws.',
  'Seven-a-side and nine-a-side are the standard youth formats in England, designed so children touch the ball more often than they would in an eleven-a-side match.',
  'Jumpers for goalposts endures as shorthand for informal football precisely because the goal size was always the first thing argued over.',
  'A kickabout with uneven sides traditionally gives the extra player to the weaker team, which is the oldest team-balancing rule there is.',
  'Beach football and futsal both have their own World Cups run by FIFA.',
  'The rule that the last two players pick teams, and the last person picked plays in goal, is not in any rulebook but is close to universal.',

  /* ── Tactics and positions ────────────────────────────────────────────── */
  'The 2-3-5 formation, once so standard it was simply called the pyramid, is the origin of shirt numbers 1 to 11.',
  'The WM formation, developed at Arsenal in the 1920s, was a direct response to the offside law change.',
  'A wing-back is a full-back given licence to attack, a role that only makes sense in a back three.',
  'The holding midfielder is sometimes called the pivot, because the team turns around them.',
  'Zonal marking assigns space; man marking assigns opponents. Most teams use a mixture and argue about which.',
  'The high press works by making the pitch small, forcing mistakes near the opponent\'s goal rather than chasing the ball everywhere.',
  'An inverted winger plays on the opposite side to their stronger foot so they can cut inside to shoot.',
  'The term "park the bus" for extreme defending was popularised in English by José Mourinho describing an opponent.',
  'A libero, or sweeper, played behind the defensive line with no marking assignment — a role largely killed off by the offside trap and the high line.',
  'Full-backs were among the least glamorous positions for most of football history and are now among the most demanding.',

  /* ── Numbers, names and oddities ──────────────────────────────────────── */
  'Goal difference can be negative, and a team has won a league on goal difference more than once in England.',
  'A clean sheet means conceding no goals. The phrase comes from the scoresheet staying blank.',
  'An own goal is credited to the scorer\'s opponents, and if a shot is going in anyway a deflection usually does not change the credit.',
  'The away goals rule, once used to break ties in two-legged European ties, was abolished by UEFA in 2021.',
  'Extra time is two periods of fifteen minutes, and both are always played in full — unlike the golden goal, which ended matches the moment someone scored.',
  'The golden goal was used in the 1990s and early 2000s and then abandoned, partly because it made teams more cautious rather than less.',
  'The silver goal, an even shorter-lived experiment, ended the match at the end of the half in which a team led.',
  'A testimonial is a match staged in honour of a long-serving player, traditionally after ten years at one club.',
  'Football clubs in Germany have historically been majority member-owned under the 50+1 rule.',
  'Many South American clubs are members\' associations rather than companies, and elect their presidents.',
  'The transfer window as a fixed period is a relatively recent invention; players once moved at almost any time.',
  'Loan deals exist so a young player can get matches, and a club is normally barred from fielding a loanee against their parent club.',
  'Squad numbers above 40 became common only after squad numbering replaced positional numbering.',
  'The captain\'s armband carries no special power in the Laws beyond taking part in the coin toss.',
  'The coin toss decides which goal a team attacks, or who kicks off — the winner chooses one and the other side gets the remainder.',
  'Kick-off alternates between the teams: whoever did not start the match starts the second half.',
  'Teams change ends at half time so that any advantage from wind, slope or sun is shared.',
  'The technical area is a marked zone, and only one person from it may give tactical instructions at a time.',
  'A manager can be sent off, and must then leave the technical area entirely.',
  'Football\'s governing body FIFA has more member associations than the United Nations has member states.',

  /* ── Culture and the wider game ───────────────────────────────────────── */
  'The Christmas truce of 1914 is remembered partly for football played between the trenches, though accounts of the matches vary considerably.',
  'Football is the most watched sport in the world by a wide margin, and the World Cup final is routinely among the most watched broadcasts of any kind.',
  'Almost every country in the world has a national football association, including many that are not sovereign states.',
  'Club colours were often chosen for the mundane reason that a founder could get that cloth cheaply.',
  'Many English clubs were founded by churches, schools or workplaces, which is why so many are named after them.',
  'Arsenal began as a works team at an armaments factory, which is the origin of both the name and the cannon.',
  'West Ham United began as Thames Ironworks, which is why they are still called the Irons.',
  'Several clubs across the world are called Corinthians after the English amateur side that toured widely in the nineteenth century.',
  'The Corinthians were said to refuse penalties on principle, believing a gentleman would not foul deliberately — and would deliberately miss if awarded one.',
  'Football chants borrow melodies from hymns, folk songs and pop, and spread between clubs remarkably quickly.',
  'The Mexican wave is named for the 1986 World Cup, where it reached a global television audience, though it predates that tournament.',
  'Goal celebrations were once considered unsporting, and players were expected to walk back for the restart.',
  'Shirt swapping at full time is a long-standing courtesy between opponents.',
  'A minute\'s applause has become common alongside a minute\'s silence, partly because it is harder to disrupt.',
  'The phrase "the beautiful game" is strongly associated with Pelé, who used it as the title of his autobiography.',
  'Football boots, kit and balls are among the most counterfeited sporting goods in the world.',
  'The offside law is the single most argued-about rule in the sport, and has been since 1863.',
  'Almost every footballing country has a phrase equivalent to "the ball is round", meaning anything can happen.',
];

const DECK_KEY = 'wfl.musings.v1';

/** localStorage is unavailable in private windows and in Node; carry on without it. */
function safeStorage() {
  try {
    const probe = '__wfl_probe__';
    globalThis.localStorage.setItem(probe, '1');
    globalThis.localStorage.removeItem(probe);
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

/**
 * Facts are dealt from a shuffled deck rather than picked at random, so nothing
 * repeats until every one has been seen. A plain random pick would show the same
 * fact twice within a handful of visits and feel broken; a date-based pick — what
 * this used to do — gave the same fact all day, so reopening the app always
 * greeted you with the one you had just read.
 *
 * The deck and its position live in localStorage, so closing the tab continues
 * where you left off instead of starting over.
 */
export function createMusingDeck({ storage = safeStorage(), random = Math.random, facts = FACTS } = {}) {
  const shuffle = (avoidFirst) => {
    const order = facts.map((_, i) => i);
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    // A reshuffle must not open with the fact the previous deck closed on.
    if (order.length > 1 && order[0] === avoidFirst) [order[0], order[1]] = [order[1], order[0]];
    return order;
  };

  const fresh = () => ({ order: shuffle(), at: -1, last: null });

  const load = () => {
    try {
      const saved = JSON.parse(storage?.getItem(DECK_KEY) ?? 'null');
      const usable = saved
        && Array.isArray(saved.order)
        && saved.order.length === facts.length
        && Number.isInteger(saved.at);
      return usable ? saved : fresh();
    } catch {
      return fresh();                     // corrupt entry, or the list changed size
    }
  };

  let deck = load();
  const save = () => { try { storage?.setItem(DECK_KEY, JSON.stringify(deck)); } catch { /* full or blocked */ } };

  return {
    /** The next fact, dealt off the top of the deck. */
    next() {
      deck.at += 1;
      if (deck.at >= deck.order.length) deck = { order: shuffle(deck.last), at: 0, last: deck.last };
      const index = deck.order[deck.at];
      deck.last = index;
      save();
      return { text: facts[index], index, total: facts.length, remaining: facts.length - deck.at - 1 };
    },

    /** How many are left before the deck is reshuffled. */
    remaining() {
      return facts.length - deck.at - 1;
    },
  };
}
