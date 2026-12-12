import { cubicPoint, navigationRoads } from './package.js';
import { createStreetAmbience } from './street-art.js';

function road(id, index, start, end, steps = 8) {
  const curve = navigationRoads.find(item => item.id === id).curves[index];
  return Array.from({ length: steps + 1 }, (_, i) =>
    cubicPoint(curve, start + (end - start) * i / steps).map(value => +value.toFixed(2)));
}

// The links between road curves follow the mouths of the actual gate passages.
// Courtyard walks stay in the clear strips between individual building footprints.
export function createCityAmbience() {
  const { sprites, routes } = createStreetAmbience();
  const avenue = 'east-west-main-street', main = 'north-south-main-street';
  const west = 'west-country-road', east = 'east-country-road', south = 'south-country-road';
  const walk = (points, people, stops, lane = 1, carts = 0, barrierId) => {
    routes.push({ points, people, carts, lane, stops, ...(barrierId && { barrierId }) });
  };
  routes[0].stops = [2, 6, 12];
  routes[1].stops = [1, 8];
  routes[2].stops = [1, 4];

  walk([...road(west, 0, .22, .06), [2024,2344], [2086,2338], [2148,2331],
    ...road(avenue, 0, .07, .33)], 4, [5, 14], 2, 1, 'gate-west');
  walk(road(avenue, 0, .34, .94), 2, [2, 6], 2);
  walk([...road(avenue, 1, .56, .86), [3852,2163], [3914,2152], [3976,2141],
    ...road(east, 0, .06, .25)], 4, [4, 16], 2, 1, 'gate-east');
  walk(road(avenue, 1, .02, .54), 2, [3, 6], 2);

  walk(road(main, 1, .02, .51), 2, [4], 2);
  walk([...road(main, 1, .53, .86), [3121,2879], [3128,2944], [3135,3009],
    ...road(south, 0, .13, .46)], 4, [4, 16], 2, 1, 'gate-south');

  walk([[2170,1838],[2320,1835],[2396,1833],[2578,1818],[2778,1800],[2890,1790]], 3, [1, 4], 1.6);
  walk([[2245,2021],[2370,2004],[2430,1980],[2640,1955]], 1, [2]);
  walk([[3555,1716],[3630,1713],[3701,1713],[3752,1727],[3798,1740]], 2, [1], 1.5, 1);
  walk([[2216,2594],[2290,2594],[2356,2585],[2423,2580]], 2, [1]);

  walk([[2777,2701],[2771,2744],[2774,2782],[2777,2818],[2822,2829],
    ...road('yamen-lane', 0, .29, .78)], 3, [1, 6], 1.5, 0, 'yamen-gate');
  walk([[3021,2172],[3110,2174],[3178,2166],[3216,2106],[3235,2005]], 3, [1, 3]);

  walk([...road('east-north-alley', 0, .01, .63), [3732,2268],[3769,2277],[3798,2275],[3832,2239]], 3, [2, 6], .85);
  walk(road('east-south-alley', 0, .02, .69), 3, [3, 5], .85);
  walk([[3487,2630],[3502,2680],[3515,2750],[3615,2793]], 2, [2], .85);

  walk(road(west, 0, .26, .91), 2, [3, 7], 1.75, 1);
  walk(road(east, 0, .26, .96), 2, [2, 5], 1.5);
  walk([[3250,760],[3364,785],[3453,789],[3561,783],[3690,753]], 2, [2], 1.5);
  return { sprites, routes };
}
