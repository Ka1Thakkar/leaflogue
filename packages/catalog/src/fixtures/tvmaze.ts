/** Trimmed TVmaze responses, shaped as the live API returns them, so tests never touch the network. */

export const TVMAZE_EPISODES: unknown = [
  { "id": 1001, "url": "https://www.tvmaze.com/episodes/1001/mushishi-1x01-the-green-seat", "name": "The Green Seat", "season": 1, "number": 1, "type": "regular", "airdate": "2005-10-22", "airtime": "02:15", "airstamp": "2005-10-21T17:15:00+00:00", "runtime": 25, "rating": { "average": 8.1 }, "image": null, "summary": "<p>Ginko meets a boy whose drawings come to life.</p>" },
  { "id": 1002, "url": "https://www.tvmaze.com/episodes/1002", "name": "The Light of the Eyelid", "season": 1, "number": 2, "type": "regular", "airdate": "2005-10-29", "runtime": 25, "summary": null },
  { "id": 1003, "url": "https://www.tvmaze.com/episodes/1003", "name": "Drops of Bells", "season": 1, "number": null, "type": "significant_special", "airdate": "2005-12-31", "runtime": 47 },
  { "id": 1004, "url": "https://www.tvmaze.com/episodes/1004", "name": "Recap", "season": 1, "number": null, "type": "insignificant_special", "airdate": "2006-01-01", "runtime": 5 },
  { "id": 1005, "url": "https://www.tvmaze.com/episodes/1005", "name": "Tender Horns", "season": 2, "number": 1, "type": "regular", "airdate": "2014-04-05", "runtime": null },
  { "id": 1006, "url": "https://www.tvmaze.com/episodes/1006", "name": "   ", "season": 2, "number": 2, "type": "regular", "airdate": "2014-04-12", "runtime": 24 },
  { "id": 1007, "url": "https://www.tvmaze.com/episodes/1007", "name": "TBA", "season": 2, "number": 3, "type": "regular", "airdate": "2099-01-01", "runtime": 24 },
  { "id": 1008, "url": "https://www.tvmaze.com/episodes/1008", "name": "Unscheduled", "season": 2, "number": 4, "type": "regular", "airdate": "", "runtime": 24 },
  { "id": 1009, "url": "https://www.tvmaze.com/episodes/1009", "name": "Broken numbers", "season": "two", "number": 5, "type": "regular", "airdate": "2014-05-01", "runtime": 99999 }
]
;

export const TVMAZE_SEARCH: unknown = [
  { "score": 0.91, "show": { "id": 3521, "url": "https://www.tvmaze.com/shows/3521/mushishi", "name": "Mushishi", "type": "Animation", "premiered": "2005-10-22", "network": { "id": 1, "name": "Fuji TV" }, "webChannel": null } },
  { "score": 0.6, "show": { "id": 7001, "name": "Mushishi Zoku Shou", "premiered": "2014-04-05", "network": null, "webChannel": { "id": 2, "name": "Crunchyroll" } } },
  { "score": 0.2, "show": { "id": -4, "name": "Bad id" } },
  { "score": 0.1, "show": { "id": 7002, "name": "Mushishi", "premiered": null } }
]
;
