import { R as __vitePreload, n as LatLngBounds, r as MapType, z as WebPlugin } from "./index-9M8b_Jtx.js";
// node_modules/fast-equals/dist/es/index.mjs
var { getOwnPropertyNames, getOwnPropertySymbols } = Object;
var { hasOwnProperty } = Object.prototype;
/**
* Combine two comparators into a single comparators.
*/
function combineComparators(comparatorA, comparatorB) {
	return function isEqual(a, b, state) {
		return comparatorA(a, b, state) && comparatorB(a, b, state);
	};
}
/**
* Wrap the provided `areItemsEqual` method to manage the circular state, allowing
* for circular references to be safely included in the comparison without creating
* stack overflows.
*/
function createIsCircular(areItemsEqual) {
	return function isCircular(a, b, state) {
		if (!a || !b || typeof a !== "object" || typeof b !== "object") return areItemsEqual(a, b, state);
		const { cache } = state;
		const cachedA = cache.get(a);
		const cachedB = cache.get(b);
		if (cachedA && cachedB) return cachedA === b && cachedB === a;
		cache.set(a, b);
		cache.set(b, a);
		const result = areItemsEqual(a, b, state);
		if (cachedA) cache.set(a, cachedA);
		else cache.delete(a);
		if (cachedB) cache.set(b, cachedB);
		else cache.delete(b);
		return result;
	};
}
/**
* Get the `@@toStringTag` of the value, if it exists.
*/
function getShortTag(value) {
	return value != null ? value[Symbol.toStringTag] : void 0;
}
/**
* Get the properties to strictly examine, which include both own properties that are
* not enumerable and symbol properties.
*/
function getStrictProperties(object) {
	return getOwnPropertyNames(object).concat(getOwnPropertySymbols(object));
}
/**
* Whether the object contains the property passed as an own property.
*/
var hasOwn = Object.hasOwn || ((object, property) => hasOwnProperty.call(object, property));
/**
* Whether the values passed are strictly equal or both NaN.
*/
function sameValueZeroEqual(a, b) {
	return a === b || !a && !b && a !== a && b !== b;
}
var PREACT_VNODE = "__v";
var PREACT_OWNER = "__o";
var REACT_OWNER = "_owner";
/**
* Above this many keys, out-of-position keys are checked with `propertyIsEnumerable` rather than by
* scanning the other object's keys. Measured in V8: scanning wins up to 50 keys and loses from 100.
*/
var MAX_SCANNED_PROPERTIES = 64;
var { getOwnPropertyDescriptor, keys } = Object;
var { propertyIsEnumerable } = Object.prototype;
/**
* Identify the element type of TypedArrays across realms and subclasses.
*/
var getTypedArrayTag = getOwnPropertyDescriptor(Object.getPrototypeOf(Int8Array.prototype), Symbol.toStringTag).get;
/**
* Whether the array buffers are equal in value.
*/
function areArrayBuffersEqual(a, b) {
	return a.byteLength === b.byteLength && areTypedArraysEqual(new Uint8Array(a), new Uint8Array(b));
}
/**
* Whether the arrays are equal in value.
*/
function areArraysEqual(a, b, state) {
	let index = a.length;
	if (b.length !== index) return false;
	while (index-- > 0) if (!state.equals(a[index], b[index], index, index, a, b, state)) return false;
	return true;
}
/**
* Whether the dataviews are equal in value.
*/
function areDataViewsEqual(a, b) {
	return a.byteLength === b.byteLength && areTypedArraysEqual(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), new Uint8Array(b.buffer, b.byteOffset, b.byteLength));
}
/**
* Whether the dates passed are equal in value.
*/
function areDatesEqual(a, b) {
	return sameValueZeroEqual(a.getTime(), b.getTime());
}
/**
* Whether the errors passed are equal in value.
*
* @note
* `name`, `message` and `stack` are own properties but are not enumerable, so they are compared
* explicitly. `cause` and `errors` are compared by value rather than by reference, matching how
* every other nested value in the comparison is treated. They are compared exactly once, regardless
* of whether they were assigned (enumerable) or set by the constructor (non-enumerable). Other own
* enumerable properties (which custom `Error` subclasses commonly add) are compared afterward.
*
* The own property comparison is inlined rather than extracted, which measured faster in V8 when
* recursing through `cause`. Keep the bytecode under V8's 460-byte TurboFan inlining limit (383 bytes
* at time of writing; check with `node --print-bytecode --print-bytecode-filter=areErrorsEqual`), or
* this stops being inlined into its callers.
*/
function areErrorsEqual(a, b, state) {
	if (a.name !== b.name || a.message !== b.message || a.stack !== b.stack) return false;
	const causeA = a.cause;
	const causeB = b.cause;
	if (causeA !== causeB && !state.equals(causeA, causeB, "cause", "cause", a, b, state)) return false;
	const errorsA = a.errors;
	const errorsB = b.errors;
	if (errorsA !== errorsB && !state.equals(errorsA, errorsB, "errors", "errors", a, b, state)) return false;
	const propertiesA = keys(a);
	const propertiesB = keys(b);
	let index = propertiesA.length;
	if (!index && !propertiesB.length) return true;
	let compared = 0;
	let property;
	while (index-- > 0) {
		property = propertiesA[index];
		if (property === "cause" || property === "errors") continue;
		if (property !== propertiesB[index] && !propertyIsEnumerable.call(b, property) || !state.equals(a[property], b[property], property, property, a, b, state)) return false;
		++compared;
	}
	const remaining = propertiesB.length - compared;
	return !remaining || remaining === (propertyIsEnumerable.call(b, "cause") ? 1 : 0) + (propertyIsEnumerable.call(b, "errors") ? 1 : 0);
}
/**
* Whether the functions passed are equal in value.
*/
function areFunctionsEqual(a, b) {
	return a === b;
}
/**
* Whether the errors passed are equal in value.
*
* @note
* `name`, `message` and `stack` are own properties but are not enumerable, so they are compared
* explicitly. `cause` and `errors` are own properties, so `areObjectsEqualStrict` compares them along
* with every other own property; they are not compared explicitly to avoid comparing them twice.
*/
function areErrorsEqualStrict(a, b, state) {
	return a.name === b.name && a.message === b.message && a.stack === b.stack && areObjectsEqualStrict(a, b, state);
}
/**
* Whether the `Map`s are equal in value.
*/
function areMapsEqual(a, b, state) {
	const size = a.size;
	if (size !== b.size) return false;
	if (!size) return true;
	const matchedIndices = new Array(size);
	const aIterable = a.entries();
	let aResult;
	let bResult;
	let index = 0;
	while (aResult = aIterable.next()) {
		if (aResult.done) break;
		const bIterable = b.entries();
		let hasMatch = false;
		let matchIndex = 0;
		while (bResult = bIterable.next()) {
			if (bResult.done) break;
			if (matchedIndices[matchIndex]) {
				matchIndex++;
				continue;
			}
			const aEntry = aResult.value;
			const bEntry = bResult.value;
			if (state.equals(aEntry[0], bEntry[0], index, matchIndex, a, b, state) && state.equals(aEntry[1], bEntry[1], aEntry[0], bEntry[0], a, b, state)) {
				hasMatch = matchedIndices[matchIndex] = true;
				break;
			}
			matchIndex++;
		}
		if (!hasMatch) return false;
		index++;
	}
	return true;
}
/**
* Whether the numbers are equal in value.
*/
var areNumbersEqual = sameValueZeroEqual;
/**
* Whether the objects are equal in value.
*/
function areObjectsEqual(a, b, state) {
	const properties = keys(a);
	const propertiesB = keys(b);
	let index = properties.length;
	if (propertiesB.length !== index) return false;
	const isScannable = index <= MAX_SCANNED_PROPERTIES;
	let property;
	while (index-- > 0) {
		property = properties[index];
		if (isReactProperty(a, b, property)) continue;
		if (property !== propertiesB[index] && !(isScannable ? propertiesB.includes(property) : propertyIsEnumerable.call(b, property)) || !state.equals(a[property], b[property], property, property, a, b, state)) return false;
	}
	return true;
}
/**
* Whether the objects are equal in value with strict property checking.
*/
function areObjectsEqualStrict(a, b, state) {
	const properties = getStrictProperties(a);
	let index = properties.length;
	if (getStrictProperties(b).length !== index) return false;
	let property;
	let descriptorA;
	let descriptorB;
	while (index-- > 0) {
		property = properties[index];
		if (!isReactProperty(a, b, property) && (!hasOwn(b, property) || !state.equals(a[property], b[property], property, property, a, b, state))) return false;
		descriptorA = getOwnPropertyDescriptor(a, property);
		descriptorB = getOwnPropertyDescriptor(b, property);
		if ((descriptorA || descriptorB) && (!descriptorA || !descriptorB || descriptorA.configurable !== descriptorB.configurable || descriptorA.enumerable !== descriptorB.enumerable || descriptorA.writable !== descriptorB.writable)) return false;
	}
	return true;
}
/**
* Whether the primitive wrappers passed are equal in value.
*/
function arePrimitiveWrappersEqual(a, b) {
	return sameValueZeroEqual(a.valueOf(), b.valueOf());
}
/**
* Whether the regexps passed are equal in value.
*/
function areRegExpsEqual(a, b) {
	return a.source === b.source && a.flags === b.flags;
}
/**
* Whether the `Set`s are equal in value.
*/
function areSetsEqual(a, b, state) {
	const size = a.size;
	if (size !== b.size) return false;
	if (!size) return true;
	const matchedIndices = new Array(size);
	const aIterable = a.values();
	let aResult;
	let bResult;
	while (aResult = aIterable.next()) {
		if (aResult.done) break;
		const bIterable = b.values();
		let hasMatch = false;
		let matchIndex = 0;
		while (bResult = bIterable.next()) {
			if (bResult.done) break;
			if (!matchedIndices[matchIndex] && state.equals(aResult.value, bResult.value, aResult.value, bResult.value, a, b, state)) {
				hasMatch = matchedIndices[matchIndex] = true;
				break;
			}
			matchIndex++;
		}
		if (!hasMatch) return false;
	}
	return true;
}
/**
* Whether the TypedArray instances are equal in value.
*/
function areTypedArraysEqual(a, b) {
	let index = a.length;
	if (b.length !== index) return false;
	const tag = getTypedArrayTag.call(a);
	if (tag === "Float64Array" || tag === "Float32Array" || tag === "Float16Array") {
		while (index-- > 0) if (a[index] !== b[index] && (a[index] === a[index] || b[index] === b[index])) return false;
		return true;
	}
	while (index-- > 0) if (a[index] !== b[index]) return false;
	return true;
}
/**
* Whether the URL instances are equal in value.
*/
function areUrlsEqual(a, b) {
	const hrefA = a.href;
	const hrefB = b.href;
	if (hrefA === hrefB) return true;
	const length = hrefA.length;
	if (length !== hrefB.length) return false;
	const start = hrefA.indexOf("?");
	if (start === -1 || start !== hrefB.indexOf("?") || hrefA.slice(0, start) !== hrefB.slice(0, start)) return false;
	let end = hrefA.indexOf("#");
	if (end === -1) {
		if (hrefB.includes("#", start)) return false;
		end = length;
	} else if (end < start || hrefB.indexOf("#", start) !== end || hrefA.slice(end) !== hrefB.slice(end)) return false;
	const queryA = hrefA.slice(start + 1, end);
	return queryA.includes("&") && areSortedPairsEqual(queryA, hrefB.slice(start + 1, end));
}
/**
* Whether two serialized query strings hold the same pairs, regardless of the order they appear in.
*
* @note
* Order is not significant, matching how the other unordered collections in the library are
* compared. Repeated keys are, so this is a comparison of multisets rather than of sets:
* `a=1&a=2` is equal to `a=2&a=1`, but not to `a=1&a=1`.
*
* In a URL's query as written, the parser treats every `&` as a separator, so splitting on it
* recovers exactly the pairs and nothing else. Empty pairs (from `a=1&` or `a=1&&b=2`) are kept, so
* they count like any other pair.
*
* Callers only reach this once they know the strings differ, so it does not check `===` first.
*/
function areSortedPairsEqual(serializedA, serializedB) {
	const pairsA = serializedA.split("&");
	const pairsB = serializedB.split("&");
	const length = pairsA.length;
	if (length !== pairsB.length) return false;
	pairsA.sort();
	pairsB.sort();
	for (let index = 0; index < length; ++index) if (pairsA[index] !== pairsB[index]) return false;
	return true;
}
function isReactProperty(a, b, property) {
	return (property === REACT_OWNER || property === PREACT_OWNER || property === PREACT_VNODE) && !!(a.$$typeof || b.$$typeof);
}
var ARRAY_BUFFER_TAG = "[object ArrayBuffer]";
var ARGUMENTS_TAG = "[object Arguments]";
var BOOLEAN_TAG = "[object Boolean]";
var DATA_VIEW_TAG = "[object DataView]";
var DATE_TAG = "[object Date]";
var ERROR_TAG = "[object Error]";
var MAP_TAG = "[object Map]";
var NUMBER_TAG = "[object Number]";
var OBJECT_TAG = "[object Object]";
var REG_EXP_TAG = "[object RegExp]";
var SET_TAG = "[object Set]";
var STRING_TAG = "[object String]";
var TYPED_ARRAY_TAGS = {
	"[object Int8Array]": true,
	"[object Uint8Array]": true,
	"[object Uint8ClampedArray]": true,
	"[object Int16Array]": true,
	"[object Uint16Array]": true,
	"[object Int32Array]": true,
	"[object Uint32Array]": true,
	"[object Float16Array]": true,
	"[object Float32Array]": true,
	"[object Float64Array]": true,
	"[object BigInt64Array]": true,
	"[object BigUint64Array]": true
};
var URL_TAG = "[object URL]";
var toString = Object.prototype.toString;
/**
* Create a comparator method based on the type-specific equality comparators passed.
*/
function createEqualityComparator({ areArrayBuffersEqual, areArraysEqual, areDataViewsEqual, areDatesEqual, areErrorsEqual, areFunctionsEqual, areMapsEqual, areNumbersEqual, areObjectsEqual, arePrimitiveWrappersEqual, areRegExpsEqual, areSetsEqual, areTypedArraysEqual, areUrlsEqual, unknownTagComparators }) {
	/**
	* compare the value of the two objects and return true if they are equivalent in values
	*/
	return function comparator(a, b, state) {
		if (a === b) return true;
		if (a == null || b == null) return false;
		const type = typeof a;
		if (type !== typeof b) return false;
		if (type !== "object") {
			if (type === "number") return areNumbersEqual(a, b, state);
			if (type === "function") return areFunctionsEqual(a, b, state);
			return false;
		}
		const constructor = a.constructor;
		if (constructor !== b.constructor) return false;
		if (constructor === Object) return areObjectsEqual(a, b, state);
		if (Array.isArray(a)) return areArraysEqual(a, b, state);
		if (constructor === Date) return areDatesEqual(a, b, state);
		if (constructor === RegExp) return areRegExpsEqual(a, b, state);
		if (constructor === Map) return areMapsEqual(a, b, state);
		if (constructor === Set) return areSetsEqual(a, b, state);
		if (constructor == null) return areObjectsEqual(a, b, state);
		const tag = toString.call(a);
		if (tag === DATE_TAG) return areDatesEqual(a, b, state);
		if (tag === REG_EXP_TAG) return areRegExpsEqual(a, b, state);
		if (tag === MAP_TAG) return areMapsEqual(a, b, state);
		if (tag === SET_TAG) return areSetsEqual(a, b, state);
		if (tag === OBJECT_TAG) return typeof a.then !== "function" && typeof b.then !== "function" && areObjectsEqual(a, b, state);
		if (tag === URL_TAG) return areUrlsEqual(a, b, state);
		if (tag === ERROR_TAG) return areErrorsEqual(a, b, state);
		if (tag === ARGUMENTS_TAG) return areObjectsEqual(a, b, state);
		if (TYPED_ARRAY_TAGS[tag]) return areTypedArraysEqual(a, b, state);
		if (tag === ARRAY_BUFFER_TAG) return areArrayBuffersEqual(a, b, state);
		if (tag === DATA_VIEW_TAG) return areDataViewsEqual(a, b, state);
		if (tag === BOOLEAN_TAG || tag === NUMBER_TAG || tag === STRING_TAG) return arePrimitiveWrappersEqual(a, b, state);
		if (unknownTagComparators) {
			let unknownTagComparator = unknownTagComparators[tag];
			if (!unknownTagComparator) {
				const shortTag = getShortTag(a);
				if (shortTag) unknownTagComparator = unknownTagComparators[shortTag];
			}
			if (unknownTagComparator) return unknownTagComparator(a, b, state);
		}
		return false;
	};
}
/**
* Create the configuration object used for building comparators.
*/
function createEqualityComparatorConfig({ circular, createCustomConfig, strict }) {
	let config = {
		areArrayBuffersEqual,
		areArraysEqual: strict ? areObjectsEqualStrict : areArraysEqual,
		areDataViewsEqual,
		areDatesEqual,
		areErrorsEqual: strict ? areErrorsEqualStrict : areErrorsEqual,
		areFunctionsEqual,
		areMapsEqual: strict ? combineComparators(areMapsEqual, areObjectsEqualStrict) : areMapsEqual,
		areNumbersEqual,
		areObjectsEqual: strict ? areObjectsEqualStrict : areObjectsEqual,
		arePrimitiveWrappersEqual,
		areRegExpsEqual,
		areSetsEqual: strict ? combineComparators(areSetsEqual, areObjectsEqualStrict) : areSetsEqual,
		areTypedArraysEqual: strict ? combineComparators(areTypedArraysEqual, areObjectsEqualStrict) : areTypedArraysEqual,
		areUrlsEqual,
		unknownTagComparators: void 0
	};
	if (createCustomConfig) config = Object.assign({}, config, createCustomConfig(config));
	if (circular) {
		const areArraysEqual = createIsCircular(config.areArraysEqual);
		const areErrorsEqual = createIsCircular(config.areErrorsEqual);
		const areMapsEqual = createIsCircular(config.areMapsEqual);
		const areObjectsEqual = createIsCircular(config.areObjectsEqual);
		const areSetsEqual = createIsCircular(config.areSetsEqual);
		const areTypedArraysEqual = strict ? createIsCircular(config.areTypedArraysEqual) : config.areTypedArraysEqual;
		config = Object.assign({}, config, {
			areArraysEqual,
			areErrorsEqual,
			areMapsEqual,
			areObjectsEqual,
			areSetsEqual,
			areTypedArraysEqual
		});
	}
	return config;
}
/**
* Default equality comparator pass-through, used as the standard `isEqual` creator for
* use inside the built comparator.
*/
function createInternalEqualityComparator(compare) {
	return function(a, b, _indexOrKeyA, _indexOrKeyB, _parentA, _parentB, state) {
		return compare(a, b, state);
	};
}
/**
* Create the `isEqual` function used by the consuming application.
*/
function createIsEqual({ circular, comparator, createState, equals, strict }) {
	if (createState) return function isEqual(a, b) {
		const { cache = circular ? /* @__PURE__ */ new WeakMap() : void 0, meta } = createState();
		return comparator(a, b, {
			cache,
			equals,
			meta,
			strict
		});
	};
	if (circular) return function isEqual(a, b) {
		return comparator(a, b, {
			cache: /* @__PURE__ */ new WeakMap(),
			equals,
			meta: void 0,
			strict
		});
	};
	const state = {
		cache: void 0,
		equals,
		meta: void 0,
		strict
	};
	return function isEqual(a, b) {
		return comparator(a, b, state);
	};
}
/**
* Whether the items passed are deeply-equal in value.
*/
var deepEqual = createCustomEqual();
createCustomEqual({ strict: true });
createCustomEqual({ circular: true });
createCustomEqual({
	circular: true,
	strict: true
});
createCustomEqual({ createInternalComparator: () => sameValueZeroEqual });
createCustomEqual({
	strict: true,
	createInternalComparator: () => sameValueZeroEqual
});
createCustomEqual({
	circular: true,
	createInternalComparator: () => sameValueZeroEqual
});
createCustomEqual({
	circular: true,
	createInternalComparator: () => sameValueZeroEqual,
	strict: true
});
/**
* Create a custom equality comparison method.
*
* This can be done to create very targeted comparisons in extreme hot-path scenarios
* where the standard methods are not performant enough, but can also be used to provide
* support for legacy environments that do not support expected features like
* `RegExp.prototype.flags` out of the box.
*/
function createCustomEqual(options = {}) {
	const { circular = false, createInternalComparator: createCustomInternalComparator, createState, strict = false } = options;
	const comparator = createEqualityComparator(createEqualityComparatorConfig(options));
	return createIsEqual({
		circular,
		comparator,
		createState,
		equals: createCustomInternalComparator ? createCustomInternalComparator(comparator) : createInternalEqualityComparator(comparator),
		strict
	});
}
// node_modules/kdbush/index.js
var ARRAY_TYPES = [
	Int8Array,
	Uint8Array,
	Uint8ClampedArray,
	Int16Array,
	Uint16Array,
	Int32Array,
	Uint32Array,
	Float32Array,
	Float64Array
];
/** @typedef {Int8ArrayConstructor | Uint8ArrayConstructor | Uint8ClampedArrayConstructor | Int16ArrayConstructor | Uint16ArrayConstructor | Int32ArrayConstructor | Uint32ArrayConstructor | Float32ArrayConstructor | Float64ArrayConstructor} TypedArrayConstructor */
/** @typedef {Int8Array | Uint8Array | Uint8ClampedArray | Int16Array | Uint16Array | Int32Array | Uint32Array | Float32Array | Float64Array} TypedArray */
var VERSION = 1;
var HEADER_SIZE = 8;
var STACK = /* @__PURE__ */ new Uint32Array(96);
var KDBush = class KDBush {
	/**
	* Creates an index from raw `ArrayBuffer` data.
	* @param {ArrayBufferLike} data
	*/
	static from(data) {
		if (!data || data.byteLength === void 0 || data.buffer) throw new Error("Data must be an instance of ArrayBuffer or SharedArrayBuffer.");
		const [magic, versionAndType] = new Uint8Array(data, 0, 2);
		if (magic !== 219) throw new Error("Data does not appear to be in a KDBush format.");
		const version = versionAndType >> 4;
		if (version !== VERSION) throw new Error(`Got v${version} data when expected v${VERSION}.`);
		const ArrayType = ARRAY_TYPES[versionAndType & 15];
		if (!ArrayType) throw new Error("Unrecognized array type.");
		const [nodeSize] = new Uint16Array(data, 2, 1);
		const [numItems] = new Uint32Array(data, 4, 1);
		return new KDBush(numItems, nodeSize, ArrayType, void 0, data);
	}
	/**
	* Creates an index that will hold a given number of items.
	* @param {number} numItems
	* @param {number} [nodeSize=64] Size of the KD-tree node (64 by default).
	* @param {TypedArrayConstructor} [ArrayType=Float64Array] The array type used for coordinates storage (`Float64Array` by default).
	* @param {ArrayBufferConstructor | SharedArrayBufferConstructor} [ArrayBufferType=ArrayBuffer] The array buffer type used for storage (`ArrayBuffer` by default).
	* @param {ArrayBufferLike} [data] (For internal use only)
	*/
	constructor(numItems, nodeSize = 64, ArrayType = Float64Array, ArrayBufferType = ArrayBuffer, data) {
		if (isNaN(numItems) || numItems < 0) throw new Error(`Unexpected numItems value: ${numItems}.`);
		this.numItems = +numItems;
		this.nodeSize = Math.min(Math.max(+nodeSize, 2), 65535);
		this.ArrayType = ArrayType;
		this.IndexArrayType = numItems < 65536 ? Uint16Array : Uint32Array;
		const arrayTypeIndex = ARRAY_TYPES.indexOf(this.ArrayType);
		const coordsByteSize = numItems * 2 * this.ArrayType.BYTES_PER_ELEMENT;
		const idsByteSize = numItems * this.IndexArrayType.BYTES_PER_ELEMENT;
		const padCoords = (8 - idsByteSize % 8) % 8;
		if (arrayTypeIndex < 0) throw new Error(`Unexpected typed array class: ${ArrayType}.`);
		if (data) {
			this.data = data;
			this.ids = new this.IndexArrayType(data, HEADER_SIZE, numItems);
			this.coords = new ArrayType(data, HEADER_SIZE + idsByteSize + padCoords, numItems * 2);
			this._pos = numItems * 2;
			this._finished = true;
		} else {
			const data = this.data = new ArrayBufferType(HEADER_SIZE + coordsByteSize + idsByteSize + padCoords);
			this.ids = new this.IndexArrayType(data, HEADER_SIZE, numItems);
			this.coords = new ArrayType(data, HEADER_SIZE + idsByteSize + padCoords, numItems * 2);
			this._pos = 0;
			this._finished = false;
			new Uint8Array(data, 0, 2).set([219, 16 + arrayTypeIndex]);
			new Uint16Array(data, 2, 1)[0] = nodeSize;
			new Uint32Array(data, 4, 1)[0] = numItems;
		}
	}
	/**
	* Add a point to the index.
	* @param {number} x
	* @param {number} y
	* @returns {number} An incremental index associated with the added item (starting from `0`).
	*/
	add(x, y) {
		const index = this._pos >> 1;
		this.ids[index] = index;
		this.coords[this._pos++] = x;
		this.coords[this._pos++] = y;
		return index;
	}
	/**
	* Perform indexing of the added points.
	*/
	finish() {
		const numAdded = this._pos >> 1;
		if (numAdded !== this.numItems) throw new Error(`Added ${numAdded} items when expected ${this.numItems}.`);
		sort(this.ids, this.coords, this.nodeSize, 0, this.numItems - 1, 0);
		this._finished = true;
		return this;
	}
	/**
	* Search the index for items within a given bounding box.
	* @param {number} minX
	* @param {number} minY
	* @param {number} maxX
	* @param {number} maxY
	* @returns {number[]} An array of indices correponding to the found items.
	*/
	range(minX, minY, maxX, maxY) {
		if (!this._finished) throw new Error("Data not yet indexed - call index.finish().");
		const { ids, coords, nodeSize } = this;
		STACK[0] = 0;
		STACK[1] = ids.length - 1;
		STACK[2] = 0;
		let sp = 3;
		const result = [];
		while (sp > 0) {
			const axis = STACK[--sp];
			const right = STACK[--sp];
			const left = STACK[--sp];
			if (right - left <= nodeSize) {
				for (let i = left; i <= right; i++) {
					const x = coords[2 * i];
					const y = coords[2 * i + 1];
					if (x >= minX && x <= maxX && y >= minY && y <= maxY) result.push(ids[i]);
				}
				continue;
			}
			const m = left + right >> 1;
			const x = coords[2 * m];
			const y = coords[2 * m + 1];
			if (x >= minX && x <= maxX && y >= minY && y <= maxY) result.push(ids[m]);
			if (axis === 0 ? minX <= x : minY <= y) {
				STACK[sp++] = left;
				STACK[sp++] = m - 1;
				STACK[sp++] = 1 - axis;
			}
			if (axis === 0 ? maxX >= x : maxY >= y) {
				STACK[sp++] = m + 1;
				STACK[sp++] = right;
				STACK[sp++] = 1 - axis;
			}
		}
		return result;
	}
	/**
	* Search the index for items within a given radius.
	* @param {number} qx
	* @param {number} qy
	* @param {number} r Query radius.
	* @returns {number[]} An array of indices correponding to the found items.
	*/
	within(qx, qy, r) {
		const result = [];
		this.withinInto(qx, qy, r, result);
		return result;
	}
	/**
	* Search the index for items within a given radius, writing matching ids into `out`
	* via indexed assignment (`out[i] = id`). Accepts any indexed-writable container —
	* a typed array sized to the expected upper bound (allocation-free, fast) or a plain
	* `Array` (which will grow as needed). Returns the number of matches written.
	* @param {number} qx
	* @param {number} qy
	* @param {number} r Query radius.
	* @param {number[] | TypedArray} out Container to write matching ids into.
	* @returns {number} The number of matches written to `out`.
	*/
	withinInto(qx, qy, r, out) {
		if (!this._finished) throw new Error("Data not yet indexed - call index.finish().");
		const { ids, coords, nodeSize } = this;
		STACK[0] = 0;
		STACK[1] = ids.length - 1;
		STACK[2] = 0;
		let sp = 3;
		let count = 0;
		const r2 = r * r;
		while (sp > 0) {
			const axis = STACK[--sp];
			const right = STACK[--sp];
			const left = STACK[--sp];
			if (right - left <= nodeSize) {
				for (let i = left; i <= right; i++) if (sqDist(coords[2 * i], coords[2 * i + 1], qx, qy) <= r2) out[count++] = ids[i];
				continue;
			}
			const m = left + right >> 1;
			const x = coords[2 * m];
			const y = coords[2 * m + 1];
			if (sqDist(x, y, qx, qy) <= r2) out[count++] = ids[m];
			if (axis === 0 ? qx - r <= x : qy - r <= y) {
				STACK[sp++] = left;
				STACK[sp++] = m - 1;
				STACK[sp++] = 1 - axis;
			}
			if (axis === 0 ? qx + r >= x : qy + r >= y) {
				STACK[sp++] = m + 1;
				STACK[sp++] = right;
				STACK[sp++] = 1 - axis;
			}
		}
		return count;
	}
};
/**
* @param {Uint16Array | Uint32Array} ids
* @param {TypedArray} coords
* @param {number} nodeSize
* @param {number} left
* @param {number} right
* @param {number} axis
*/
function sort(ids, coords, nodeSize, left, right, axis) {
	if (right - left <= nodeSize) return;
	const m = left + right >> 1;
	select(ids, coords, m, left, right, axis);
	sort(ids, coords, nodeSize, left, m - 1, 1 - axis);
	sort(ids, coords, nodeSize, m + 1, right, 1 - axis);
}
/**
* Custom Floyd-Rivest selection algorithm: sort ids and coords so that
* [left..k-1] items are smaller than k-th item (on either x or y axis)
* @param {Uint16Array | Uint32Array} ids
* @param {TypedArray} coords
* @param {number} k
* @param {number} left
* @param {number} right
* @param {number} axis
*/
function select(ids, coords, k, left, right, axis) {
	while (right > left) {
		if (right - left > 600) {
			const n = right - left + 1;
			const m = k - left + 1;
			const z = Math.log(n);
			const s = .5 * Math.exp(2 * z / 3);
			const sd = .5 * Math.sqrt(z * s * (n - s) / n) * (m - n / 2 < 0 ? -1 : 1);
			select(ids, coords, k, Math.max(left, Math.floor(k - m * s / n + sd)), Math.min(right, Math.floor(k + (n - m) * s / n + sd)), axis);
		}
		const t = coords[2 * k + axis];
		let i = left;
		let j = right;
		swapItem(ids, coords, left, k);
		if (coords[2 * right + axis] > t) swapItem(ids, coords, left, right);
		while (i < j) {
			swapItem(ids, coords, i, j);
			i++;
			j--;
			while (coords[2 * i + axis] < t) i++;
			while (coords[2 * j + axis] > t) j--;
		}
		if (coords[2 * left + axis] === t) swapItem(ids, coords, left, j);
		else {
			j++;
			swapItem(ids, coords, j, right);
		}
		if (j <= k) left = j + 1;
		if (k <= j) right = j - 1;
	}
}
/**
* @param {Uint16Array | Uint32Array} ids
* @param {TypedArray} coords
* @param {number} i
* @param {number} j
*/
function swapItem(ids, coords, i, j) {
	swap(ids, i, j);
	swap(coords, 2 * i, 2 * j);
	swap(coords, 2 * i + 1, 2 * j + 1);
}
/**
* @param {TypedArray} arr
* @param {number} i
* @param {number} j
*/
function swap(arr, i, j) {
	const tmp = arr[i];
	arr[i] = arr[j];
	arr[j] = tmp;
}
/**
* @param {number} ax
* @param {number} ay
* @param {number} bx
* @param {number} by
*/
function sqDist(ax, ay, bx, by) {
	const dx = ax - bx;
	const dy = ay - by;
	return dx * dx + dy * dy;
}
// node_modules/supercluster/index.js
var defaultOptions = {
	minZoom: 0,
	maxZoom: 16,
	minPoints: 2,
	radius: 40,
	extent: 512,
	nodeSize: 64,
	log: false,
	generateId: false,
	reduce: null,
	map: (props) => props
};
var fround = Math.fround || ((tmp) => ((x) => {
	tmp[0] = +x;
	return tmp[0];
}))(/* @__PURE__ */ new Float32Array(1));
var OFFSET_ZOOM = 2;
var OFFSET_ID = 3;
var OFFSET_PARENT = 4;
var OFFSET_NUM = 5;
var OFFSET_PROP = 6;
var Supercluster = class {
	constructor(options) {
		this.options = Object.assign(Object.create(defaultOptions), options);
		this.trees = new Array(this.options.maxZoom + 1);
		this.stride = this.options.reduce ? 7 : 6;
		this.clusterProps = [];
	}
	load(points) {
		const { log, minZoom, maxZoom } = this.options;
		if (log) console.time("total time");
		const timerId = `prepare ${points.length} points`;
		if (log) console.time(timerId);
		this.points = points;
		const data = [];
		for (let i = 0; i < points.length; i++) {
			const p = points[i];
			if (!p.geometry) continue;
			const [lng, lat] = p.geometry.coordinates;
			const x = fround(lngX(lng));
			const y = fround(latY(lat));
			data.push(x, y, 1e400, i, -1, 1);
			if (this.options.reduce) data.push(0);
		}
		let tree = this.trees[maxZoom + 1] = this._createTree(data);
		if (log) console.timeEnd(timerId);
		for (let z = maxZoom; z >= minZoom; z--) {
			const now = +Date.now();
			tree = this.trees[z] = this._createTree(this._cluster(tree, z));
			if (log) console.log("z%d: %d clusters in %dms", z, tree.numItems, +Date.now() - now);
		}
		if (log) console.timeEnd("total time");
		return this;
	}
	getClusters(bbox, zoom) {
		let minLng = ((bbox[0] + 180) % 360 + 360) % 360 - 180;
		const minLat = Math.max(-90, Math.min(90, bbox[1]));
		let maxLng = bbox[2] === 180 ? 180 : ((bbox[2] + 180) % 360 + 360) % 360 - 180;
		const maxLat = Math.max(-90, Math.min(90, bbox[3]));
		if (bbox[2] - bbox[0] >= 360) {
			minLng = -180;
			maxLng = 180;
		} else if (minLng > maxLng) {
			const easternHem = this.getClusters([
				minLng,
				minLat,
				180,
				maxLat
			], zoom);
			const westernHem = this.getClusters([
				-180,
				minLat,
				maxLng,
				maxLat
			], zoom);
			return easternHem.concat(westernHem);
		}
		const tree = this.trees[this._limitZoom(zoom)];
		const ids = tree.range(lngX(minLng), latY(maxLat), lngX(maxLng), latY(minLat));
		const data = tree.data;
		const clusters = [];
		for (const id of ids) {
			const k = this.stride * id;
			clusters.push(data[k + OFFSET_NUM] > 1 ? getClusterJSON(data, k, this.clusterProps) : this.points[data[k + OFFSET_ID]]);
		}
		return clusters;
	}
	getChildren(clusterId) {
		const originId = this._getOriginId(clusterId);
		const originZoom = this._getOriginZoom(clusterId);
		const errorMsg = "No cluster with the specified id.";
		const tree = this.trees[originZoom];
		if (!tree) throw new Error(errorMsg);
		const data = tree.data;
		if (originId * this.stride >= data.length) throw new Error(errorMsg);
		const r = this.options.radius / (this.options.extent * Math.pow(2, originZoom - 1));
		const x = data[originId * this.stride];
		const y = data[originId * this.stride + 1];
		const ids = tree.within(x, y, r);
		const children = [];
		for (const id of ids) {
			const k = id * this.stride;
			if (data[k + OFFSET_PARENT] === clusterId) children.push(data[k + OFFSET_NUM] > 1 ? getClusterJSON(data, k, this.clusterProps) : this.points[data[k + OFFSET_ID]]);
		}
		if (children.length === 0) throw new Error(errorMsg);
		return children;
	}
	getLeaves(clusterId, limit, offset) {
		limit = limit || 10;
		offset = offset || 0;
		const leaves = [];
		this._appendLeaves(leaves, clusterId, limit, offset, 0);
		return leaves;
	}
	getTile(z, x, y) {
		const tree = this.trees[this._limitZoom(z)];
		const z2 = Math.pow(2, z);
		const { extent, radius } = this.options;
		const p = radius / extent;
		const top = (y - p) / z2;
		const bottom = (y + 1 + p) / z2;
		const tile = { features: [] };
		this._addTileFeatures(tree.range((x - p) / z2, top, (x + 1 + p) / z2, bottom), tree.data, x, y, z2, tile);
		if (x === 0) this._addTileFeatures(tree.range(1 - p / z2, top, 1, bottom), tree.data, z2, y, z2, tile);
		if (x === z2 - 1) this._addTileFeatures(tree.range(0, top, p / z2, bottom), tree.data, -1, y, z2, tile);
		return tile.features.length ? tile : null;
	}
	getClusterExpansionZoom(clusterId) {
		let expansionZoom = this._getOriginZoom(clusterId) - 1;
		while (expansionZoom <= this.options.maxZoom) {
			const children = this.getChildren(clusterId);
			expansionZoom++;
			if (children.length !== 1) break;
			clusterId = children[0].properties.cluster_id;
		}
		return expansionZoom;
	}
	_appendLeaves(result, clusterId, limit, offset, skipped) {
		const children = this.getChildren(clusterId);
		for (const child of children) {
			const props = child.properties;
			if (props && props.cluster) {
				if (skipped + props.point_count <= offset) skipped += props.point_count;
				else skipped = this._appendLeaves(result, props.cluster_id, limit, offset, skipped);
			} else if (skipped < offset) skipped++;
			else result.push(child);
			if (result.length === limit) break;
		}
		return skipped;
	}
	_createTree(data) {
		const tree = new KDBush(data.length / this.stride | 0, this.options.nodeSize, Float32Array);
		for (let i = 0; i < data.length; i += this.stride) tree.add(data[i], data[i + 1]);
		tree.finish();
		tree.data = data;
		return tree;
	}
	_addTileFeatures(ids, data, x, y, z2, tile) {
		for (const i of ids) {
			const k = i * this.stride;
			const isCluster = data[k + OFFSET_NUM] > 1;
			let tags, px, py;
			if (isCluster) {
				tags = getClusterProperties(data, k, this.clusterProps);
				px = data[k];
				py = data[k + 1];
			} else {
				const p = this.points[data[k + OFFSET_ID]];
				tags = p.properties;
				const [lng, lat] = p.geometry.coordinates;
				px = lngX(lng);
				py = latY(lat);
			}
			const f = {
				type: 1,
				geometry: [[Math.round(this.options.extent * (px * z2 - x)), Math.round(this.options.extent * (py * z2 - y))]],
				tags
			};
			let id;
			if (isCluster || this.options.generateId) id = data[k + OFFSET_ID];
			else id = this.points[data[k + OFFSET_ID]].id;
			if (id !== void 0) f.id = id;
			tile.features.push(f);
		}
	}
	_limitZoom(z) {
		return Math.max(this.options.minZoom, Math.min(Math.floor(+z), this.options.maxZoom + 1));
	}
	_cluster(tree, zoom) {
		const { radius, extent, reduce, minPoints } = this.options;
		const r = radius / (extent * Math.pow(2, zoom));
		const data = tree.data;
		const nextData = [];
		const stride = this.stride;
		for (let i = 0; i < data.length; i += stride) {
			if (data[i + OFFSET_ZOOM] <= zoom) continue;
			data[i + OFFSET_ZOOM] = zoom;
			const x = data[i];
			const y = data[i + 1];
			const neighborIds = tree.within(data[i], data[i + 1], r);
			const numPointsOrigin = data[i + OFFSET_NUM];
			let numPoints = numPointsOrigin;
			for (const neighborId of neighborIds) {
				const k = neighborId * stride;
				if (data[k + OFFSET_ZOOM] > zoom) numPoints += data[k + OFFSET_NUM];
			}
			if (numPoints > numPointsOrigin && numPoints >= minPoints) {
				let wx = x * numPointsOrigin;
				let wy = y * numPointsOrigin;
				let clusterProperties;
				let clusterPropIndex = -1;
				const id = ((i / stride | 0) << 5) + (zoom + 1) + this.points.length;
				for (const neighborId of neighborIds) {
					const k = neighborId * stride;
					if (data[k + OFFSET_ZOOM] <= zoom) continue;
					data[k + OFFSET_ZOOM] = zoom;
					const numPoints2 = data[k + OFFSET_NUM];
					wx += data[k] * numPoints2;
					wy += data[k + 1] * numPoints2;
					data[k + OFFSET_PARENT] = id;
					if (reduce) {
						if (!clusterProperties) {
							clusterProperties = this._map(data, i, true);
							clusterPropIndex = this.clusterProps.length;
							this.clusterProps.push(clusterProperties);
						}
						reduce(clusterProperties, this._map(data, k));
					}
				}
				data[i + OFFSET_PARENT] = id;
				nextData.push(wx / numPoints, wy / numPoints, 1e400, id, -1, numPoints);
				if (reduce) nextData.push(clusterPropIndex);
			} else {
				for (let j = 0; j < stride; j++) nextData.push(data[i + j]);
				if (numPoints > 1) for (const neighborId of neighborIds) {
					const k = neighborId * stride;
					if (data[k + OFFSET_ZOOM] <= zoom) continue;
					data[k + OFFSET_ZOOM] = zoom;
					for (let j = 0; j < stride; j++) nextData.push(data[k + j]);
				}
			}
		}
		return nextData;
	}
	_getOriginId(clusterId) {
		return clusterId - this.points.length >> 5;
	}
	_getOriginZoom(clusterId) {
		return (clusterId - this.points.length) % 32;
	}
	_map(data, i, clone) {
		if (data[i + OFFSET_NUM] > 1) {
			const props = this.clusterProps[data[i + OFFSET_PROP]];
			return clone ? Object.assign({}, props) : props;
		}
		const original = this.points[data[i + OFFSET_ID]].properties;
		const result = this.options.map(original);
		return clone && result === original ? Object.assign({}, result) : result;
	}
};
function getClusterJSON(data, i, clusterProps) {
	return {
		type: "Feature",
		id: data[i + OFFSET_ID],
		properties: getClusterProperties(data, i, clusterProps),
		geometry: {
			type: "Point",
			coordinates: [xLng(data[i]), yLat(data[i + 1])]
		}
	};
}
function getClusterProperties(data, i, clusterProps) {
	const count = data[i + OFFSET_NUM];
	const abbrev = count >= 1e4 ? `${Math.round(count / 1e3)}k` : count >= 1e3 ? `${Math.round(count / 100) / 10}k` : count;
	const propIndex = data[i + OFFSET_PROP];
	const properties = propIndex === -1 ? {} : Object.assign({}, clusterProps[propIndex]);
	return Object.assign(properties, {
		cluster: true,
		cluster_id: data[i + OFFSET_ID],
		point_count: count,
		point_count_abbreviated: abbrev
	});
}
function lngX(lng) {
	return lng / 360 + .5;
}
function latY(lat) {
	const sin = Math.sin(lat * Math.PI / 180);
	const y = .5 - .25 * Math.log((1 + sin) / (1 - sin)) / Math.PI;
	return y < 0 ? 0 : y > 1 ? 1 : y;
}
function xLng(x) {
	return (x - .5) * 360;
}
function yLat(y) {
	const y2 = (180 - y * 360) * Math.PI / 180;
	return 360 * Math.atan(Math.exp(y2)) / Math.PI - 90;
}
// node_modules/@googlemaps/markerclusterer/dist/index.esm.mjs
/******************************************************************************
Copyright (c) Microsoft Corporation.

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY
AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM
LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR
OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
PERFORMANCE OF THIS SOFTWARE.
***************************************************************************** */
function __rest(s, e) {
	var t = {};
	for (var p in s) if (Object.prototype.hasOwnProperty.call(s, p) && e.indexOf(p) < 0) t[p] = s[p];
	if (s != null && typeof Object.getOwnPropertySymbols === "function") {
		for (var i = 0, p = Object.getOwnPropertySymbols(s); i < p.length; i++) if (e.indexOf(p[i]) < 0 && Object.prototype.propertyIsEnumerable.call(s, p[i])) t[p[i]] = s[p[i]];
	}
	return t;
}
/**
* Copyright 2023 Google LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*      http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
/**
* util class that creates a common set of convenience functions to wrap
* shared behavior of Advanced Markers and Markers.
*/
var MarkerUtils = class {
	static isAdvancedMarkerAvailable(map) {
		return google.maps.marker && map.getMapCapabilities().isAdvancedMarkersAvailable === true;
	}
	static isAdvancedMarker(marker) {
		return google.maps.marker && marker instanceof google.maps.marker.AdvancedMarkerElement;
	}
	static setMap(marker, map) {
		if (this.isAdvancedMarker(marker)) marker.map = map;
		else marker.setMap(map);
	}
	static getPosition(marker) {
		if (this.isAdvancedMarker(marker)) {
			if (marker.position) {
				if (marker.position instanceof google.maps.LatLng) return marker.position;
				if (Number.isFinite(marker.position.lat) && Number.isFinite(marker.position.lng)) return new google.maps.LatLng(marker.position.lat, marker.position.lng);
			}
			return new google.maps.LatLng(null);
		}
		return marker.getPosition();
	}
	static getVisible(marker) {
		if (this.isAdvancedMarker(marker))
 /**
		* Always return true for Advanced Markers because the clusterer
		* uses getVisible as a way to count legacy markers not as an actual
		* indicator of visibility for some reason. Even when markers are hidden
		* Marker.getVisible returns `true` and this is used to set the marker count
		* on the cluster. See the behavior of Cluster.count
		*/
		return true;
		return marker.getVisible();
	}
};
/**
* Copyright 2021 Google LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*      http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
var Cluster = class {
	constructor({ markers, position }) {
		this.markers = [];
		if (markers) this.markers = markers;
		if (position) {
			if (position instanceof google.maps.LatLng) this._position = position;
			else this._position = new google.maps.LatLng(position);
		}
	}
	get bounds() {
		if (this.markers.length === 0 && !this._position) return;
		const bounds = new google.maps.LatLngBounds(this._position, this._position);
		for (const marker of this.markers) bounds.extend(MarkerUtils.getPosition(marker));
		return bounds;
	}
	get position() {
		return this._position || this.bounds.getCenter();
	}
	/**
	* Get the count of **visible** markers.
	*/
	get count() {
		return this.markers.filter((m) => MarkerUtils.getVisible(m)).length;
	}
	/**
	* Add a marker to the cluster.
	*/
	push(marker) {
		this.markers.push(marker);
	}
	/**
	* Cleanup references and remove marker from map.
	*/
	delete() {
		if (this.marker) {
			MarkerUtils.setMap(this.marker, null);
			this.marker = void 0;
		}
		this.markers.length = 0;
	}
};
/**
* Copyright 2021 Google LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*      http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
/**
* A typescript assertion function used in cases where typescript has to be
* convinced that the object in question can not be null.
*
* @param value
* @param message
*/
function assertNotNull(value, message = "assertion failed") {
	if (value === null || value === void 0) throw Error(message);
}
/**
* Copyright 2021 Google LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*      http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
/**
* @hidden
*/
var AbstractAlgorithm = class {
	constructor({ maxZoom = 16 }) {
		this.maxZoom = maxZoom;
	}
	/**
	* Helper function to bypass clustering based upon some map state such as
	* zoom, number of markers, etc.
	*
	* ```typescript
	*  cluster({markers, map}: AlgorithmInput): Cluster[] {
	*    if (shouldBypassClustering(map)) {
	*      return this.noop({markers})
	*    }
	* }
	* ```
	*/
	noop({ markers }) {
		return noop(markers);
	}
};
/**
* @hidden
*/
var noop = (markers) => {
	return markers.map((marker) => new Cluster({
		position: MarkerUtils.getPosition(marker),
		markers: [marker]
	}));
};
/**
* Copyright 2021 Google LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*      http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
/**
* A very fast JavaScript algorithm for geospatial point clustering using KD trees.
*
* @see https://www.npmjs.com/package/supercluster for more information on options.
*/
var SuperClusterAlgorithm = class extends AbstractAlgorithm {
	constructor(_a) {
		var { maxZoom, radius = 60 } = _a, options = __rest(_a, ["maxZoom", "radius"]);
		super({ maxZoom });
		this.markers = [];
		this.clusters = [];
		this.state = { zoom: -1 };
		this.superCluster = new Supercluster(Object.assign({
			maxZoom: this.maxZoom,
			radius
		}, options));
	}
	calculate(input) {
		let changed = false;
		let zoom = input.map.getZoom();
		assertNotNull(zoom);
		zoom = Math.round(zoom);
		const state = { zoom };
		if (!deepEqual(input.markers, this.markers)) {
			changed = true;
			this.markers = [...input.markers];
			const points = this.markers.map((marker) => {
				const position = MarkerUtils.getPosition(marker);
				return {
					type: "Feature",
					geometry: {
						type: "Point",
						coordinates: [position.lng(), position.lat()]
					},
					properties: { marker }
				};
			});
			this.superCluster.load(points);
		}
		if (!changed) {
			if (this.state.zoom <= this.maxZoom || state.zoom <= this.maxZoom) changed = !deepEqual(this.state, state);
		}
		this.state = state;
		if (input.markers.length === 0) {
			this.clusters = [];
			return {
				clusters: this.clusters,
				changed
			};
		}
		if (changed) this.clusters = this.cluster(input);
		return {
			clusters: this.clusters,
			changed
		};
	}
	cluster({ map }) {
		const zoom = map.getZoom();
		assertNotNull(zoom);
		return this.superCluster.getClusters([
			-180,
			-90,
			180,
			90
		], Math.round(zoom)).map((feature) => this.transformCluster(feature));
	}
	transformCluster({ geometry: { coordinates: [lng, lat] }, properties }) {
		if (properties.cluster) return new Cluster({
			markers: this.superCluster.getLeaves(properties.cluster_id, 1e400).map((leaf) => leaf.properties.marker),
			position: {
				lat,
				lng
			}
		});
		const marker = properties.marker;
		return new Cluster({
			markers: [marker],
			position: MarkerUtils.getPosition(marker)
		});
	}
};
/**
* Copyright 2021 Google LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*      http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
/**
* Provides statistics on all clusters in the current render cycle for use in {@link Renderer.render}.
*/
var ClusterStats = class {
	constructor(markers, clusters) {
		this.markers = { sum: markers.length };
		const clusterMarkerCounts = clusters.map((a) => a.count);
		const clusterMarkerSum = clusterMarkerCounts.reduce((a, b) => a + b, 0);
		this.clusters = {
			count: clusters.length,
			markers: {
				mean: clusterMarkerSum / clusters.length,
				sum: clusterMarkerSum,
				min: Math.min(...clusterMarkerCounts),
				max: Math.max(...clusterMarkerCounts)
			}
		};
	}
};
var DefaultRenderer = class {
	/**
	* The default render function for the library used by {@link MarkerClusterer}.
	*
	* Currently set to use the following:
	*
	* ```typescript
	* // change color if this cluster has more markers than the mean cluster
	* const color =
	*   count > Math.max(10, stats.clusters.markers.mean)
	*     ? "#ff0000"
	*     : "#0000ff";
	*
	* // create svg url with fill color
	* const svg = window.btoa(`
	* <svg fill="${color}" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240">
	*   <circle cx="120" cy="120" opacity=".6" r="70" />
	*   <circle cx="120" cy="120" opacity=".3" r="90" />
	*   <circle cx="120" cy="120" opacity=".2" r="110" />
	*   <circle cx="120" cy="120" opacity=".1" r="130" />
	* </svg>`);
	*
	* // create marker using svg icon
	* return new google.maps.Marker({
	*   position,
	*   icon: {
	*     url: `data:image/svg+xml;base64,${svg}`,
	*     scaledSize: new google.maps.Size(45, 45),
	*   },
	*   label: {
	*     text: String(count),
	*     color: "rgba(255,255,255,0.9)",
	*     fontSize: "12px",
	*   },
	*   // adjust zIndex to be above other markers
	*   zIndex: 1000 + count,
	* });
	* ```
	*/
	render({ count, position }, stats, map) {
		const svg = `<svg fill="${count > Math.max(10, stats.clusters.markers.mean) ? "#ff0000" : "#0000ff"}" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="50" height="50">
<circle cx="120" cy="120" opacity=".6" r="70" />
<circle cx="120" cy="120" opacity=".3" r="90" />
<circle cx="120" cy="120" opacity=".2" r="110" />
<text x="50%" y="50%" style="fill:#fff" text-anchor="middle" font-size="50" dominant-baseline="middle" font-family="roboto,arial,sans-serif">${count}</text>
</svg>`;
		const title = `Cluster of ${count} markers`, zIndex = Number(google.maps.Marker.MAX_ZINDEX) + count;
		if (MarkerUtils.isAdvancedMarkerAvailable(map)) {
			const svgEl = new DOMParser().parseFromString(svg, "image/svg+xml").documentElement;
			svgEl.setAttribute("transform", "translate(0 25)");
			const clusterOptions = {
				map,
				position,
				zIndex,
				title,
				content: svgEl
			};
			return new google.maps.marker.AdvancedMarkerElement(clusterOptions);
		}
		const clusterOptions = {
			position,
			zIndex,
			title,
			icon: {
				url: `data:image/svg+xml;base64,${btoa(svg)}`,
				anchor: new google.maps.Point(25, 25)
			}
		};
		return new google.maps.Marker(clusterOptions);
	}
};
/**
* Copyright 2019 Google LLC. All Rights Reserved.
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*      http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
/**
* Extends an object's prototype by another's.
*
* @param type1 The Type to be extended.
* @param type2 The Type to extend with.
* @ignore
*/
function extend(type1, type2) {
	/* istanbul ignore next */
	for (let property in type2.prototype) type1.prototype[property] = type2.prototype[property];
}
/**
* @ignore
*/
var OverlayViewSafe = class OverlayViewSafe {
	constructor() {
		extend(OverlayViewSafe, google.maps.OverlayView);
	}
};
/**
* Copyright 2021 Google LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*      http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
var MarkerClustererEvents;
(function(MarkerClustererEvents) {
	MarkerClustererEvents["CLUSTERING_BEGIN"] = "clusteringbegin";
	MarkerClustererEvents["CLUSTERING_END"] = "clusteringend";
	MarkerClustererEvents["CLUSTER_CLICK"] = "click";
	MarkerClustererEvents["GMP_CLICK"] = "gmp-click";
})(MarkerClustererEvents || (MarkerClustererEvents = {}));
var defaultOnClusterClickHandler = (_, cluster, map) => {
	if (cluster.bounds) map.fitBounds(cluster.bounds);
};
/**
* MarkerClusterer creates and manages per-zoom-level clusters for large amounts
* of markers. See {@link MarkerClustererOptions} for more details.
*
*/
var MarkerClusterer = class extends OverlayViewSafe {
	constructor({ map, markers = [], algorithmOptions = {}, algorithm = new SuperClusterAlgorithm(algorithmOptions), renderer = new DefaultRenderer(), onClusterClick = defaultOnClusterClickHandler }) {
		super();
		/** @see {@link MarkerClustererOptions.map} */
		this.map = null;
		this.idleListener = null;
		this.markers = [...markers];
		this.clusters = [];
		this.algorithm = algorithm;
		this.renderer = renderer;
		this.onClusterClick = onClusterClick;
		if (map) this.setMap(map);
	}
	addMarker(marker, noDraw) {
		if (this.markers.includes(marker)) return;
		this.markers.push(marker);
		if (!noDraw) this.render();
	}
	addMarkers(markers, noDraw) {
		markers.forEach((marker) => {
			this.addMarker(marker, true);
		});
		if (!noDraw) this.render();
	}
	removeMarker(marker, noDraw) {
		const index = this.markers.indexOf(marker);
		if (index === -1) return false;
		MarkerUtils.setMap(marker, null);
		this.markers.splice(index, 1);
		if (!noDraw) this.render();
		return true;
	}
	removeMarkers(markers, noDraw) {
		let removed = false;
		markers.forEach((marker) => {
			removed = this.removeMarker(marker, true) || removed;
		});
		if (removed && !noDraw) this.render();
		return removed;
	}
	clearMarkers(noDraw) {
		this.markers.length = 0;
		if (!noDraw) this.render();
	}
	/**
	* Recalculates and draws all the marker clusters.
	*/
	render() {
		const map = this.getMap();
		if (map instanceof google.maps.Map && map.getProjection()) {
			google.maps.event.trigger(this, MarkerClustererEvents.CLUSTERING_BEGIN, this);
			const { clusters, changed } = this.algorithm.calculate({
				markers: this.markers,
				map,
				mapCanvasProjection: this.getProjection()
			});
			if (changed || changed == void 0) {
				const singleMarker = /* @__PURE__ */ new Set();
				for (const cluster of clusters) if (cluster.markers.length == 1) singleMarker.add(cluster.markers[0]);
				const groupMarkers = [];
				for (const cluster of this.clusters) {
					if (cluster.marker == null) continue;
					if (cluster.markers.length == 1) {
						if (!singleMarker.has(cluster.marker)) MarkerUtils.setMap(cluster.marker, null);
					} else groupMarkers.push(cluster.marker);
				}
				this.clusters = clusters;
				this.renderClusters();
				requestAnimationFrame(() => groupMarkers.forEach((marker) => MarkerUtils.setMap(marker, null)));
			}
			google.maps.event.trigger(this, MarkerClustererEvents.CLUSTERING_END, this);
		}
	}
	onAdd() {
		const map = this.getMap();
		assertNotNull(map);
		this.idleListener = map.addListener("idle", this.render.bind(this));
		this.render();
	}
	onRemove() {
		if (this.idleListener) google.maps.event.removeListener(this.idleListener);
		this.reset();
	}
	reset() {
		this.markers.forEach((marker) => MarkerUtils.setMap(marker, null));
		this.clusters.forEach((cluster) => cluster.delete());
		this.clusters = [];
	}
	renderClusters() {
		const stats = new ClusterStats(this.markers, this.clusters);
		const map = this.getMap();
		this.clusters.forEach((cluster) => {
			if (cluster.markers.length === 1) cluster.marker = cluster.markers[0];
			else {
				cluster.marker = this.renderer.render(cluster, stats, map);
				cluster.markers.forEach((marker) => MarkerUtils.setMap(marker, null));
				if (this.onClusterClick) {
					const markerClickEventName = MarkerUtils.isAdvancedMarker(cluster.marker) ? MarkerClustererEvents.GMP_CLICK : MarkerClustererEvents.CLUSTER_CLICK;
					cluster.marker.addListener(
						markerClickEventName,
						/* istanbul ignore next */
						(event) => {
							google.maps.event.trigger(this, MarkerClustererEvents.CLUSTER_CLICK, cluster);
							this.onClusterClick(event, cluster, map);
						}
					);
				}
			}
			MarkerUtils.setMap(cluster.marker, map);
		});
	}
};
// node_modules/@capacitor/google-maps/dist/esm/web.js
var CapacitorGoogleMapsWeb = class extends WebPlugin {
	constructor() {
		super(...arguments);
		this.gMapsRef = void 0;
		this.AdvancedMarkerElement = void 0;
		this.PinElement = void 0;
		this.maps = {};
		this.currMarkerId = 0;
		this.currTileOverlayId = 0;
		this.currPolygonId = 0;
		this.currCircleId = 0;
		this.currPolylineId = 0;
		this.currMapId = 0;
		this.onClusterClickHandler = (_, cluster, map) => {
			var _a;
			const mapId = this.getIdFromMap(map);
			const items = [];
			if (cluster.markers != void 0 && this.AdvancedMarkerElement) {
				for (const marker of cluster.markers) if (marker instanceof this.AdvancedMarkerElement) {
					const markerId = this.getIdFromMarker(mapId, marker);
					const position = marker.position;
					items.push({
						markerId,
						latitude: position.lat,
						longitude: position.lng,
						title: (_a = marker.title) !== null && _a !== void 0 ? _a : "",
						snippet: ""
					});
				}
			}
			this.notifyListeners("onClusterClick", {
				mapId,
				latitude: cluster.position.lat,
				longitude: cluster.position.lng,
				size: cluster.count,
				items
			});
		};
	}
	getIdFromMap(map) {
		for (const id in this.maps) if (this.maps[id].map == map) return id;
		return "";
	}
	getIdFromMarker(mapId, marker) {
		for (const id in this.maps[mapId].markers) if (this.maps[mapId].markers[id] == marker) return id;
		return "";
	}
	async importGoogleLib(apiKey, region, language) {
		if (this.gMapsRef === void 0) {
			const lib = await __vitePreload(() => import("./dist-2KTCzOkm.js"), [], import.meta.url);
			lib.setOptions({
				key: apiKey !== null && apiKey !== void 0 ? apiKey : "",
				language,
				region
			});
			this.gMapsRef = await lib.importLibrary("maps");
			const { AdvancedMarkerElement, PinElement } = await google.maps.importLibrary("marker");
			this.AdvancedMarkerElement = AdvancedMarkerElement;
			this.PinElement = PinElement;
			console.log("Loaded google maps API");
		}
	}
	async enableTouch(_args) {
		this.maps[_args.id].map.setOptions({ gestureHandling: "auto" });
	}
	async disableTouch(_args) {
		this.maps[_args.id].map.setOptions({ gestureHandling: "none" });
	}
	async setCamera(_args) {
		this.maps[_args.id].map.moveCamera({
			center: _args.config.coordinate,
			heading: _args.config.bearing,
			tilt: _args.config.angle,
			zoom: _args.config.zoom
		});
	}
	async getMapType(_args) {
		let type = this.maps[_args.id].map.getMapTypeId();
		if (type !== void 0) {
			if (type === "roadmap") type = MapType.Normal;
			return { type: `${type.charAt(0).toUpperCase()}${type.slice(1)}` };
		}
		throw new Error("Map type is undefined");
	}
	async setMapType(_args) {
		let mapType = _args.mapType.toLowerCase();
		if (_args.mapType === MapType.Normal) mapType = "roadmap";
		this.maps[_args.id].map.setMapTypeId(mapType);
	}
	async enableIndoorMaps() {
		throw new Error("Method not supported on web.");
	}
	async enableTrafficLayer(_args) {
		var _a;
		const trafficLayer = (_a = this.maps[_args.id].trafficLayer) !== null && _a !== void 0 ? _a : new google.maps.TrafficLayer();
		if (_args.enabled) {
			trafficLayer.setMap(this.maps[_args.id].map);
			this.maps[_args.id].trafficLayer = trafficLayer;
		} else if (this.maps[_args.id].trafficLayer) {
			trafficLayer.setMap(null);
			this.maps[_args.id].trafficLayer = void 0;
		}
	}
	async enableAccessibilityElements() {
		throw new Error("Method not supported on web.");
	}
	dispatchMapEvent() {
		throw new Error("Method not supported on web.");
	}
	async enableCurrentLocation(_args) {
		if (_args.enabled) {
			if (navigator.geolocation) navigator.geolocation.getCurrentPosition((position) => {
				const pos = {
					lat: position.coords.latitude,
					lng: position.coords.longitude
				};
				this.maps[_args.id].map.setCenter(pos);
				this.notifyListeners("onMyLocationButtonClick", {});
				this.notifyListeners("onMyLocationClick", {});
			}, () => {
				throw new Error("Geolocation not supported on web browser.");
			});
			else throw new Error("Geolocation not supported on web browser.");
		}
	}
	async setPadding(_args) {
		const bounds = this.maps[_args.id].map.getBounds();
		if (bounds !== void 0) this.maps[_args.id].map.fitBounds(bounds, _args.padding);
	}
	async getMapBounds(_args) {
		const bounds = this.maps[_args.id].map.getBounds();
		if (!bounds) throw new Error("Google Map Bounds could not be found.");
		return new LatLngBounds({
			southwest: {
				lat: bounds.getSouthWest().lat(),
				lng: bounds.getSouthWest().lng()
			},
			center: {
				lat: bounds.getCenter().lat(),
				lng: bounds.getCenter().lng()
			},
			northeast: {
				lat: bounds.getNorthEast().lat(),
				lng: bounds.getNorthEast().lng()
			}
		});
	}
	async fitBounds(_args) {
		const map = this.maps[_args.id].map;
		const bounds = this.getLatLngBounds(_args.bounds);
		map.fitBounds(bounds, _args.padding);
	}
	async addTileOverlay(_args) {
		const tileOverlay = _args.tileOverlay;
		const map = this.maps[_args.id].map;
		const id = "" + this.currTileOverlayId;
		const customMapOverlay = new google.maps.ImageMapType({
			getTileUrl: function(coord, zoom) {
				return tileOverlay.url.replace("{x}", `${coord.x}`).replace("{y}", `${coord.y}`).replace("{z}", `${zoom}`);
			},
			tileSize: new google.maps.Size(256, 256),
			opacity: tileOverlay.opacity
		});
		this.maps[_args.id].tileOverlays[id] = customMapOverlay;
		map.overlayMapTypes.push(customMapOverlay);
		this.currTileOverlayId++;
		return { id };
	}
	async removeTileOverlay(_args) {
		const map = this.maps[_args.id].map;
		if (!map) return;
		for (let i = 0; i < map.overlayMapTypes.getLength(); i++) if (map.overlayMapTypes.getAt(i) === this.maps[_args.id].tileOverlays[_args.tileOverlayId]) {
			map.overlayMapTypes.removeAt(i);
			delete this.maps[_args.id].tileOverlays[_args.tileOverlayId];
			break;
		}
	}
	async addMarkers(_args) {
		const markerIds = [];
		const map = this.maps[_args.id];
		for (const markerArgs of _args.markers) {
			const advancedMarker = this.buildMarkerOpts(markerArgs, map.map);
			const id = "" + this.currMarkerId;
			map.markers[id] = advancedMarker;
			await this.setMarkerListeners(_args.id, id, advancedMarker);
			markerIds.push(id);
			this.currMarkerId++;
		}
		return { ids: markerIds };
	}
	async addMarker(_args) {
		const advancedMarker = this.buildMarkerOpts(_args.marker, this.maps[_args.id].map);
		const id = "" + this.currMarkerId;
		this.maps[_args.id].markers[id] = advancedMarker;
		await this.setMarkerListeners(_args.id, id, advancedMarker);
		this.currMarkerId++;
		return { id };
	}
	async removeMarkers(_args) {
		const map = this.maps[_args.id];
		for (const id of _args.markerIds) if (map.markers[id]) {
			map.markers[id].map = null;
			delete map.markers[id];
		}
	}
	async removeMarker(_args) {
		if (this.maps[_args.id].markers[_args.markerId]) {
			this.maps[_args.id].markers[_args.markerId].map = null;
			delete this.maps[_args.id].markers[_args.markerId];
		}
	}
	async addPolygons(args) {
		const polygonIds = [];
		const map = this.maps[args.id];
		for (const polygonArgs of args.polygons) {
			const polygon = new google.maps.Polygon(polygonArgs);
			polygon.setMap(map.map);
			const id = "" + this.currPolygonId;
			this.maps[args.id].polygons[id] = polygon;
			this.setPolygonListeners(args.id, id, polygon);
			polygonIds.push(id);
			this.currPolygonId++;
		}
		return { ids: polygonIds };
	}
	async removePolygons(args) {
		const map = this.maps[args.id];
		for (const id of args.polygonIds) {
			map.polygons[id].setMap(null);
			delete map.polygons[id];
		}
	}
	async addCircles(args) {
		const circleIds = [];
		const map = this.maps[args.id];
		for (const circleArgs of args.circles) {
			const circle = new google.maps.Circle(circleArgs);
			circle.setMap(map.map);
			const id = "" + this.currCircleId;
			this.maps[args.id].circles[id] = circle;
			this.setCircleListeners(args.id, id, circle);
			circleIds.push(id);
			this.currCircleId++;
		}
		return { ids: circleIds };
	}
	async removeCircles(args) {
		const map = this.maps[args.id];
		for (const id of args.circleIds) {
			map.circles[id].setMap(null);
			delete map.circles[id];
		}
	}
	async addPolylines(args) {
		const lineIds = [];
		const map = this.maps[args.id];
		for (const polylineArgs of args.polylines) {
			const polyline = new google.maps.Polyline(polylineArgs);
			polyline.set("tag", polylineArgs.tag);
			polyline.setMap(map.map);
			const id = "" + this.currPolylineId;
			this.maps[args.id].polylines[id] = polyline;
			this.setPolylineListeners(args.id, id, polyline);
			lineIds.push(id);
			this.currPolylineId++;
		}
		return { ids: lineIds };
	}
	async removePolylines(args) {
		const map = this.maps[args.id];
		for (const id of args.polylineIds) {
			map.polylines[id].setMap(null);
			delete map.polylines[id];
		}
	}
	async enableClustering(_args) {
		var _a;
		const markers = [];
		for (const id in this.maps[_args.id].markers) markers.push(this.maps[_args.id].markers[id]);
		this.maps[_args.id].markerClusterer = new MarkerClusterer({
			map: this.maps[_args.id].map,
			markers,
			algorithm: new SuperClusterAlgorithm({ minPoints: (_a = _args.minClusterSize) !== null && _a !== void 0 ? _a : 4 }),
			onClusterClick: this.onClusterClickHandler
		});
	}
	async disableClustering(_args) {
		const mapInstance = this.maps[_args.id];
		if (mapInstance.markerClusterer) {
			const markers = Object.values(mapInstance.markers);
			mapInstance.markerClusterer.setMap(null);
			mapInstance.markerClusterer = void 0;
			for (const marker of markers) marker.map = mapInstance.map;
		}
	}
	async onScroll() {
		throw new Error("Method not supported on web.");
	}
	async onResize() {
		throw new Error("Method not supported on web.");
	}
	async onDisplay() {
		throw new Error("Method not supported on web.");
	}
	async create(_args) {
		console.log(`Create map: ${_args.id}`);
		await this.importGoogleLib(_args.apiKey, _args.region, _args.language);
		const config = Object.assign({}, _args.config);
		if (!config.mapId) config.mapId = `capacitor_map_${this.currMapId++}`;
		this.maps[_args.id] = {
			map: new window.google.maps.Map(_args.element, config),
			element: _args.element,
			markers: {},
			tileOverlays: {},
			polygons: {},
			circles: {},
			polylines: {}
		};
		this.setMapListeners(_args.id);
	}
	async destroy(_args) {
		console.log(`Destroy map: ${_args.id}`);
		const mapItem = this.maps[_args.id];
		mapItem.element.innerHTML = "";
		mapItem.map.unbindAll();
		delete this.maps[_args.id];
	}
	async mapBoundsContains(_args) {
		const bounds = this.getLatLngBounds(_args.bounds);
		const point = new google.maps.LatLng(_args.point.lat, _args.point.lng);
		return { contains: bounds.contains(point) };
	}
	async mapBoundsExtend(_args) {
		const bounds = this.getLatLngBounds(_args.bounds);
		const point = new google.maps.LatLng(_args.point.lat, _args.point.lng);
		bounds.extend(point);
		return { bounds: new LatLngBounds({
			southwest: {
				lat: bounds.getSouthWest().lat(),
				lng: bounds.getSouthWest().lng()
			},
			center: {
				lat: bounds.getCenter().lat(),
				lng: bounds.getCenter().lng()
			},
			northeast: {
				lat: bounds.getNorthEast().lat(),
				lng: bounds.getNorthEast().lng()
			}
		}) };
	}
	getLatLngBounds(_args) {
		return new google.maps.LatLngBounds(new google.maps.LatLng(_args.southwest.lat, _args.southwest.lng), new google.maps.LatLng(_args.northeast.lat, _args.northeast.lng));
	}
	async setCircleListeners(mapId, circleId, circle) {
		circle.addListener("click", () => {
			this.notifyListeners("onCircleClick", {
				mapId,
				circleId,
				tag: circle.get("tag")
			});
		});
	}
	async setPolygonListeners(mapId, polygonId, polygon) {
		polygon.addListener("click", () => {
			this.notifyListeners("onPolygonClick", {
				mapId,
				polygonId,
				tag: polygon.get("tag")
			});
		});
	}
	async setPolylineListeners(mapId, polylineId, polyline) {
		polyline.addListener("click", () => {
			this.notifyListeners("onPolylineClick", {
				mapId,
				polylineId,
				tag: polyline.get("tag")
			});
		});
	}
	async setMarkerListeners(mapId, markerId, marker) {
		marker.addListener("click", () => {
			var _a;
			const position = marker.position;
			this.notifyListeners("onMarkerClick", {
				mapId,
				markerId,
				latitude: position.lat,
				longitude: position.lng,
				title: (_a = marker.title) !== null && _a !== void 0 ? _a : "",
				snippet: ""
			});
		});
		if (marker.gmpDraggable) {
			marker.addListener("dragstart", () => {
				var _a;
				const position = marker.position;
				this.notifyListeners("onMarkerDragStart", {
					mapId,
					markerId,
					latitude: position.lat,
					longitude: position.lng,
					title: (_a = marker.title) !== null && _a !== void 0 ? _a : "",
					snippet: ""
				});
			});
			marker.addListener("drag", () => {
				var _a;
				const position = marker.position;
				this.notifyListeners("onMarkerDrag", {
					mapId,
					markerId,
					latitude: position.lat,
					longitude: position.lng,
					title: (_a = marker.title) !== null && _a !== void 0 ? _a : "",
					snippet: ""
				});
			});
			marker.addListener("dragend", () => {
				var _a;
				const position = marker.position;
				this.notifyListeners("onMarkerDragEnd", {
					mapId,
					markerId,
					latitude: position.lat,
					longitude: position.lng,
					title: (_a = marker.title) !== null && _a !== void 0 ? _a : "",
					snippet: ""
				});
			});
		}
	}
	async setMapListeners(mapId) {
		const map = this.maps[mapId].map;
		map.addListener("idle", async () => {
			var _a, _b;
			const bounds = await this.getMapBounds({ id: mapId });
			this.notifyListeners("onCameraIdle", {
				mapId,
				bearing: map.getHeading(),
				bounds,
				latitude: (_a = map.getCenter()) === null || _a === void 0 ? void 0 : _a.lat(),
				longitude: (_b = map.getCenter()) === null || _b === void 0 ? void 0 : _b.lng(),
				tilt: map.getTilt(),
				zoom: map.getZoom()
			});
		});
		map.addListener("center_changed", () => {
			this.notifyListeners("onCameraMoveStarted", {
				mapId,
				isGesture: true
			});
		});
		map.addListener("bounds_changed", async () => {
			var _a, _b;
			const bounds = await this.getMapBounds({ id: mapId });
			this.notifyListeners("onBoundsChanged", {
				mapId,
				bearing: map.getHeading(),
				bounds,
				latitude: (_a = map.getCenter()) === null || _a === void 0 ? void 0 : _a.lat(),
				longitude: (_b = map.getCenter()) === null || _b === void 0 ? void 0 : _b.lng(),
				tilt: map.getTilt(),
				zoom: map.getZoom()
			});
		});
		map.addListener("click", (e) => {
			var _a, _b;
			this.notifyListeners("onMapClick", {
				mapId,
				latitude: (_a = e.latLng) === null || _a === void 0 ? void 0 : _a.lat(),
				longitude: (_b = e.latLng) === null || _b === void 0 ? void 0 : _b.lng()
			});
		});
		this.notifyListeners("onMapReady", { mapId });
	}
	buildMarkerOpts(marker, map) {
		var _a;
		if (!this.AdvancedMarkerElement || !this.PinElement) throw new Error("Marker library not loaded");
		let content;
		if (marker.iconUrl) {
			const img = document.createElement("img");
			img.src = marker.iconUrl;
			if (marker.iconSize) {
				img.style.width = `${marker.iconSize.width}px`;
				img.style.height = `${marker.iconSize.height}px`;
			}
			content = img;
		} else {
			const pinOptions = {
				scale: (_a = marker.opacity) !== null && _a !== void 0 ? _a : 1,
				glyph: marker.title,
				background: marker.tintColor ? `rgb(${marker.tintColor.r}, ${marker.tintColor.g}, ${marker.tintColor.b})` : void 0
			};
			content = new this.PinElement(pinOptions).element;
		}
		return new this.AdvancedMarkerElement({
			position: marker.coordinate,
			map,
			content,
			title: marker.title,
			gmpDraggable: marker.draggable
		});
	}
};
export { CapacitorGoogleMapsWeb };
