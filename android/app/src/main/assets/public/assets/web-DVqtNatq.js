import { z as WebPlugin } from "./index-9M8b_Jtx.js";
// node_modules/@capacitor/preferences/dist/esm/web.js
var PreferencesWeb = class extends WebPlugin {
	constructor() {
		super(...arguments);
		this.group = "CapacitorStorage";
	}
	async configure({ group }) {
		if (typeof group === "string") this.group = group;
	}
	async get(options) {
		return { value: this.impl.getItem(this.applyPrefix(options.key)) };
	}
	async set(options) {
		this.impl.setItem(this.applyPrefix(options.key), options.value);
	}
	async remove(options) {
		this.impl.removeItem(this.applyPrefix(options.key));
	}
	async keys() {
		return { keys: this.rawKeys().map((k) => k.substring(this.prefix.length)) };
	}
	async clear() {
		for (const key of this.rawKeys()) this.impl.removeItem(key);
	}
	async migrate() {
		var _a;
		const migrated = [];
		const existing = [];
		const oldprefix = "_cap_";
		const keys = Object.keys(this.impl).filter((k) => k.indexOf(oldprefix) === 0);
		for (const oldkey of keys) {
			const key = oldkey.substring(5);
			const value = (_a = this.impl.getItem(oldkey)) !== null && _a !== void 0 ? _a : "";
			const { value: currentValue } = await this.get({ key });
			if (typeof currentValue === "string") existing.push(key);
			else {
				await this.set({
					key,
					value
				});
				migrated.push(key);
			}
		}
		return {
			migrated,
			existing
		};
	}
	async removeOld() {
		const oldprefix = "_cap_";
		const keys = Object.keys(this.impl).filter((k) => k.indexOf(oldprefix) === 0);
		for (const oldkey of keys) this.impl.removeItem(oldkey);
	}
	get impl() {
		return window.localStorage;
	}
	get prefix() {
		return this.group === "NativeStorage" ? "" : `${this.group}.`;
	}
	rawKeys() {
		return Object.keys(this.impl).filter((k) => k.indexOf(this.prefix) === 0);
	}
	applyPrefix(key) {
		return this.prefix + key;
	}
};
export { PreferencesWeb };
