// A football fact a day. No network call — the list ships with the app, and the
// day picks the entry, so everyone in the group sees the same one on the same day.

export const FACTS = [
  'A pitch has no single legal size. The Laws allow anything from 90 to 120 metres long and 45 to 90 metres wide, which is why grounds genuinely differ.',
  'The offside law once required three defenders between the attacker and the goal. Dropping it to two in 1925 caused goals to jump sharply almost overnight.',
  'Goal nets were the idea of Liverpool engineer John Alexander Brodie, patented in 1889. Before that, arguments about whether the ball had gone in were settled by shouting.',
  'Red and yellow cards were introduced at the 1970 World Cup. Referee Ken Aston thought of them at a traffic light after confusion over bookings at the 1966 tournament.',
  'Substitutes were not allowed at the World Cup until 1970. Before then an injured player either carried on or his team played a man short.',
  'The back-pass rule arrived in 1992. Until then a defender could roll the ball to the keeper to pick up, and teams ran the clock down doing exactly that.',
  'Brazil are the only nation to have appeared at every men\'s World Cup.',
  'The fastest goal in World Cup history came after about 11 seconds, scored by Hakan Şükür for Turkey against South Korea in 2002.',
  'The record international scoreline is Australia 31, American Samoa 0, in 2001. Archie Thompson scored 13 of them, itself a record for one player in an international.',
  'Until 1912 a goalkeeper could handle the ball anywhere in his own half. The law was changed to confine handling to the penalty area.',
  'Three points for a win started in England in 1981 to discourage teams settling for draws. The World Cup adopted it in 1994.',
  'The penalty kick was added to the laws in 1891 and was controversial — some clubs felt it insulted gentlemen to assume they would foul deliberately.',
  'Sheffield FC, founded in 1857, is the oldest surviving football club in the world.',
  'The first official international was Scotland against England in 1872. It finished goalless.',
  'Shirt numbers were first worn in England in 1928, by Arsenal and Chelsea on the same afternoon.',
  'A crossbar became compulsory in 1875, replacing a length of tape strung between the posts.',
  'Corner kicks entered the laws in 1872.',
  'Penalty shootouts were adopted by FIFA in 1970. The first at a World Cup settled the 1982 semi-final between West Germany and France.',
  'The word "soccer" is English, not American. It comes from clipping "association" in association football, in the Oxford slang habit of adding "-er".',
  'Real Madrid won the first five European Cups, from 1956 to 1960.',
  'Goal-line technology was used at a World Cup for the first time in 2014; VAR followed in 2018.',
  'The Jules Rimet trophy was given to Brazil permanently after their third win in 1970. The trophy used since 1974 is a different one.',
  'Futsal began in Uruguay around 1930, devised by Juan Carlos Ceriani so children could play on basketball courts.',
  'The 1950 World Cup had no final. It was decided by a final group, and the deciding match happened to be Uruguay against Brazil at the Maracanã.',
  'That 1950 deciding match drew an official crowd near 173,850 — the largest ever recorded at a football match, and by most estimates an undercount.',
  'Only eight nations have won the men\'s World Cup: Uruguay, Italy, Germany, Brazil, England, Argentina, France and Spain.',
  'A match ball must measure 68 to 70 centimetres around and weigh 410 to 450 grams at kick-off.',
  'Rogério Ceni, a goalkeeper, scored more than 130 career goals from free kicks and penalties for São Paulo.',
  'The halfway line exists for the kick-off law: opponents must stay in their own half until the ball is played.',
  'Referees are generally credited with first using a whistle in the late 1870s. Before that they waved a handkerchief or simply shouted.',
];

/**
 * The same fact for everyone on a given day, rolling over at local midnight.
 * `offset` lets a reader step through the rest without changing the day's pick.
 */
export function factForToday(offset = 0) {
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  const day = Math.floor(midnight.getTime() / 86400000);
  const index = (((day + offset) % FACTS.length) + FACTS.length) % FACTS.length;
  return { text: FACTS[index], index, total: FACTS.length };
}
