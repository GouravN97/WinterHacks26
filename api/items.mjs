// The item types everyone agreed on. Every shelter gets a need row for each one,
// so a shelter can ask for any of them later (changeNeed needs the row to exist).
export const ITEM_TYPES = ['blankets', 'jackets', 'sweaters', 'socks'];

// Every bundle holds this many items, and every need is a multiple of it.
export const BUNDLE_SIZE = 5;
