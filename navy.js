// Reference table for naval vessels seen in the area: transponder name -> ship, class and role.
// Hand-compiled from public naval references. A vessel missing from the table simply shows no class.
// Each row: [flag codes (first three MMSI digits), pattern in the broadcast name, ship name, class, role, photo search words]
var NAVY = [
  // Denmark
  [[219, 220], /\bP520\b/, 'HDMS Diana', 'Diana-class patrol vessel', 'Coastal patrol and surveillance of Danish waters', 'Diana P520'],
  [[219, 220], /\bP521\b/, 'HDMS Freja', 'Diana-class patrol vessel', 'Coastal patrol and surveillance of Danish waters', 'Freja P521'],
  [[219, 220], /\bP522\b|HAVFRUEN/, 'HDMS Havfruen', 'Diana-class patrol vessel', 'Coastal patrol and surveillance of Danish waters', 'Havfruen P522'],
  [[219, 220], /\bP523\b/, 'HDMS Najaden', 'Diana-class patrol vessel', 'Coastal patrol and surveillance of Danish waters', 'Najaden P523'],
  [[219, 220], /\bP524\b/, 'HDMS Nymfen', 'Diana-class patrol vessel', 'Coastal patrol and surveillance of Danish waters', 'Nymfen P524'],
  [[219, 220], /\bP525\b/, 'HDMS Rota', 'Diana-class patrol vessel', 'Coastal patrol and surveillance of Danish waters', 'Rota P525'],
  [[219, 220], /\bF357\b/, 'HDMS Thetis', 'Thetis-class ocean patrol vessel', 'Long-range patrol, normally North Atlantic and Arctic', 'Thetis F357'],
  [[219, 220], /\bF359\b|VAEDDEREN/, 'HDMS Vaedderen', 'Thetis-class ocean patrol vessel', 'Long-range patrol, normally North Atlantic and Arctic', 'Vædderen F359'],
  [[219, 220], /\bF360\b|HVIDBJOERNEN/, 'HDMS Hvidbjoernen', 'Thetis-class ocean patrol vessel', 'Long-range patrol, normally North Atlantic and Arctic', 'Hvidbjørnen F360'],
  [[219, 220], /\bF361\b/, 'HDMS Iver Huitfeldt', 'Iver Huitfeldt-class frigate', 'Air defence frigate', 'Iver Huitfeldt F361'],
  [[219, 220], /\bF362\b/, 'HDMS Peter Willemoes', 'Iver Huitfeldt-class frigate', 'Air defence frigate', 'Peter Willemoes F362'],
  [[219, 220], /\bF363\b/, 'HDMS Niels Juel', 'Iver Huitfeldt-class frigate', 'Air defence frigate', 'Niels Juel F363'],
  [[219, 220], /\bF341\b/, 'HDMS Absalon', 'Absalon-class frigate', 'Anti-submarine and flexible support frigate', 'Absalon F341'],
  [[219, 220], /\bF342\b/, 'HDMS Esbern Snare', 'Absalon-class frigate', 'Anti-submarine and flexible support frigate', 'Esbern Snare F342'],
  [[219, 220], /KNUD RASMUSSEN/, 'HDMS Knud Rasmussen', 'Knud Rasmussen-class patrol vessel', 'Ice-strengthened Arctic patrol vessel', 'Knud Rasmussen P570'],
  [[219, 220], /\bA541\b/, 'HDMS Birkholm', 'Holm-class multi-role vessel', 'Survey and training', 'Birkholm A541'],
  [[219, 220], /\bA542\b/, 'HDMS Fyrholm', 'Holm-class multi-role vessel', 'Survey and training', 'Fyrholm A542'],
  [[219, 220], /\bA543\b/, 'HDMS Ertholm', 'Holm-class multi-role vessel', 'Survey and training', 'Ertholm A543'],
  [[219, 220], /\bMSD5\b/, 'HDMS Hirsholm', 'Holm-class mine countermeasures vessel', 'Controls remotely operated minesweeping drones', 'Hirsholm MSD5'],
  [[219, 220], /\bMSF ?[1-4]\b/, null, 'MSF-class minesweeping drone', 'Remotely operated minesweeper', null],
  [[219, 220], /\bY311\b/, 'HDMS Soeloeven', 'Diving support vessel', 'Navy diving and underwater work', 'Søløven Y311'],
  [[219, 220], /DANNEBROG/, 'HDMY Dannebrog', 'Royal yacht', 'Danish royal yacht, crewed by the navy', 'Dannebrog A540 royal yacht'],
  [[219, 220], /GUNNAR THORSON/, 'Gunnar Thorson', 'Environmental protection vessel', 'Oil-spill response', 'Gunnar Thorson A560'],
  [[219, 220], /GUNNAR SEIDENFADEN/, 'Gunnar Seidenfaden', 'Environmental protection vessel', 'Oil-spill response', 'Gunnar Seidenfaden A561'],
  [[219, 220], /\bMHV ?[89]\d\d\b/, null, 'Naval Home Guard cutter', 'Volunteer-crewed patrol, surveillance and rescue', null],
  // Germany
  [[211, 218], /\bF260\b/, 'Braunschweig', 'Braunschweig-class corvette (K130)', 'Surface warfare in coastal waters', 'Braunschweig F260'],
  [[211, 218], /\bF261\b/, 'Magdeburg', 'Braunschweig-class corvette (K130)', 'Surface warfare in coastal waters', 'Magdeburg F261'],
  [[211, 218], /\bF262\b/, 'Erfurt', 'Braunschweig-class corvette (K130)', 'Surface warfare in coastal waters', 'Erfurt F262'],
  [[211, 218], /\bF224\b/, 'Sachsen-Anhalt', 'Baden-Wuerttemberg-class frigate (F125)', 'Long-endurance stabilisation and patrol frigate', 'Sachsen-Anhalt F224'],
  [[211, 218], /\bA50\b/, 'Alster', 'Oste-class fleet service ship', 'Signals and electronic intelligence gathering', 'Alster A50'],
  [[211, 218], /\bA511\b/, 'Elbe', 'Elbe-class tender', 'Support ship for small naval units', 'Tender Elbe A511'],
  [[211, 218], /\bA515\b/, 'Main', 'Elbe-class tender', 'Support ship for small naval units', 'Tender Main A515'],
  [[211, 218], /\bA1411\b/, 'Berlin', 'Berlin-class replenishment ship', 'Fuel and stores supply for task groups', 'Berlin A1411'],
  [[211, 218], /\bM1062\b/, 'Sulzbach-Rosenberg', 'Frankenthal-class minehunter', 'Mine hunting', 'Sulzbach-Rosenberg M1062'],
  [[211, 218], /\bM1063\b/, 'Bad Bevensen', 'Frankenthal-class minehunter', 'Mine hunting', 'Bad Bevensen M1063'],
  [[211, 218], /\bM1067\b/, 'Bad Rappenau', 'Frankenthal-class minehunter', 'Mine hunting', 'Bad Rappenau M1067'],
  [[211, 218], /\bM1068\b/, 'Datteln', 'Frankenthal-class minehunter', 'Mine hunting', 'Datteln M1068'],
  [[211, 218], /GORCH FOCK/, 'Gorch Fock', 'Sail training ship', 'Officer training under sail', 'Gorch Fock 1958 ship'],
  [[211, 218], /^(KALKGRUND|STOLLERGRUND)$/, null, 'Stollergrund-class trials boat', 'Weapons and sensor trials', null],
  [[211, 218], /^(PUTLOS|TODENDORF|BAUMHOLDER|MUNSTER)$/, null, 'Todendorf-class range safety boat', 'Keeps firing ranges clear', null],
  [[211, 218], /^(BALTRUM|JUIST)$/, null, 'Wangerooge-class tug', 'Seagoing tug and training', null],
  // Others
  [[232, 233, 234, 235], /PRINCE OF WALES/, 'HMS Prince of Wales', 'Queen Elizabeth-class aircraft carrier', 'Aircraft carrier', 'HMS Prince of Wales R09'],
  [[257, 258, 259], /FRIDTJOF NANSEN/, 'HNoMS Fridtjof Nansen', 'Fridtjof Nansen-class frigate', 'Anti-submarine frigate', 'Fridtjof Nansen F310'],
  [[261], /CZERNICKI/, 'ORP Kontradmiral Xawery Czernicki', 'Logistic support ship', 'Command and support ship for mine countermeasures', 'ORP Kontradmirał Xawery Czernicki'],
  [[244, 245, 246], /SCHIEDAM/, 'HNLMS Schiedam', 'Alkmaar-class minehunter', 'Mine hunting', 'Schiedam M860'],
  [[244, 245, 246], /MERCUUR/, 'HNLMS Mercuur', 'Submarine support ship', 'Torpedo recovery and submarine support', 'Mercuur A900'],
  [[244, 245, 246], /\bA834\b/, 'HNLMS Den Helder', 'Combat support ship', 'Fuel and stores supply for task groups', 'Den Helder A834'],
  [[244, 245, 246], /VAN KINSBERGEN/, 'Van Kinsbergen', 'Naval training vessel', 'Navigation and seamanship training', 'Van Kinsbergen A902']
];
function navyOf(s) {
  if (s.cat !== 'military' || !s.name) return null;
  var mid = +String(s.mmsi).slice(0, 3), name = s.name.toUpperCase().replace(/\s+/g, ' ').trim();
  for (var i = 0; i < NAVY.length; i++) if (NAVY[i][0].indexOf(mid) !== -1 && NAVY[i][1].test(name)) return { ship: NAVY[i][2], cls: NAVY[i][3], role: NAVY[i][4], q: NAVY[i][5] };
  return null;
}
