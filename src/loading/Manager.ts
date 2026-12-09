import Descriptor from '../scene/descriptors/Descriptor';
import AssetServer from 'loading/AssetServer';

/**
 * Base class for the per-type asset managers (models, textures, shaders, text).
 *
 * Loading is two-step: `add...()` / addDescriptor() immediately returns a resource object that is
 * still empty, and load() fills it in. Requests are deduplicated: adding the same descriptor
 * again returns the same resource, whether it is queued, loading or already cached.
 *
 * Most code should go through AssetsManager rather than individual managers.
 *
 * Subclasses implement createResource() and loadResource(). By convention loadResource()
 * rejects with the descriptor itself on failure.
 */
class Manager<T extends Descriptor, R> {
	path: string;
	assetServer: AssetServer;
	queue: any;
	loading: any;
	cache: any;
	cacheSize: any;
	callbacks: any;
	progressCallbacks: any;
	loadingCount = 0;
	/** Set source callback to overwrite any source before it is used to create a descriptor. */
	sourceCallback = (source: string) => this.path + source;
	/** Set descriptor callback to overwrite any descriptor parameters before it is requested. */
	descriptorCallback = (descriptor: T) => descriptor;
	/** Called when new descriptor is added that is not yet cached or already loading */
	onAddToQueue = (descriptor: T) => {};
	/** Called when descriptor has been loaded */
	onLoaded = (descriptor: T) => {};

	/**
	 * Constructor
	 * @param assetsPath Default search path for any assets requested
	 * @param assetServer Server used to read asset data
	 */
	constructor(assetsPath?, assetServer = new AssetServer()) {
		var scope = this;

		this.assetServer = assetServer;

		// Ensure valid path for concatenation
		this.path = '';
		if (assetsPath)
			this.path = assetsPath;
		if (this.path.length > 0 && this.path.slice(-1) != '/')
			this.path += '/';

		this.queue=[];				// Waiting queue (all items that are currently waiting)
		this.loading=[];			// Loading queue (all items that are currently loading)
		this.cache={};				// Cached descriptors thats data is already loaded
		this.cacheSize=0;			// Items in cache
		this.callbacks=[];			// List of callbacks added by load method
		this.progressCallbacks=[];	// List of progress callbacks added by load method
	}

	/** @return Count of all resources managed by this manager. This includes
		queued resources, loading resources and cached resources. */
	getTotalItems(): any {
		return this.queue.length+this.loadingCount+this.cacheSize;
	}

	/** @return Count of queued or loading resources */
	getWaitingItems(): any {
		return this.queue.length+this.loadingCount;
	}

	/** Gets loading progress. This can be overridden by child-managers
		that use composition of other managers to load child-resources.
		@return Current loading progress from 0 to 1 */
	getProgress(): number {
		if(this.getTotalItems()==0) return 1;	// No items added means ready
		return 1.0-this.getWaitingItems()/this.getTotalItems();
	}

	// Public methods
	/**
	 * Queues a descriptor for loading, unless an identical one is already cached, loading or
	 * queued. Nothing is fetched until load() is called.
	 * @param descriptor Describes the resource to load
	 * @return The resource; it is filled in once loaded. Identical descriptors share one resource
	 */
	addDescriptor(descriptor: T): R {
		// Search for resource in cache
		var resource = this.cache[descriptor.serialize(['id'])];
		if(resource) {
			return resource;
		}

		// Search for resource in loading queue or in waiting queue
		resource = this.getLoadingResource(descriptor);

		if(resource) {
			return resource;
		}

		this.onAddToQueue(descriptor);

		// Resource not found in cache or loading queue. Add it to waiting queue.
		resource = this.createResource(descriptor);

		this.queue.push([descriptor, descriptor.serialize(['id']), resource]);
		return resource;
	}

	/** Gets resource that is being loaded
		@param descriptor Descriptor describing a resource
		@return Resource being loaded that corresponds to the resource or null, if this
						descriptor is not being loaded */
	getLoadingResource(descriptor): any {
		var descriptorString=descriptor.serialize(['id']);
		for(var l in this.loading) {
			if(this.loading[l][1]==descriptorString) return this.loading[l][2];
		}
		for(var q in this.queue) {
			if(this.queue[q][1]==descriptorString) return this.queue[q][2];
		}
		return null;
	}

	/**
	 * Removes a resource from the cache, so the next request loads it again.
	 * @param descriptor The cache key, i.e. `descriptor.serialize(['id'])`, not the descriptor itself
	 */
	removeFromCache(descriptor): any {
		delete this.cache[descriptor];
		this.cacheSize--;
	}

	/** Forgets all cached resources. Does not free GPU resources held by them */
	cleanCache(): any {
		this.cache={};
		this.cacheSize=0;
	}

	/**
	 * Starts loading everything queued so far. Failed resources are logged and skipped; they do
	 * not reject the returned promise.
	 * @param callback Called once nothing is queued or loading any more
	 * @param progressCallback Called with getProgress() each time a resource finishes
	 * @return Resolves when the resources queued by this call have settled
	 */
	async load(callback?, progressCallback?) {
		if(progressCallback) {
			this.progressCallbacks.push(progressCallback);
		}

		if(callback) {
			this.callbacks.push(callback);
			if (this.callbacks.length > 1) {
				if(this.queue.length == 0) {
					this.callDoneCallbacks();
				}
			}
		}

		this.loadingCount += this.queue.length;
		this.loading.push(...this.queue);
		const queue = (this.queue as any[]).map(
			next => async () => {
				try {
					const [d, r] = await this.loadResource(next[0], next[2]);
					this.cache[d.serialize(['id'])] = r;	// Cache resource
					this.cacheSize++;							// Remember that we have more items cached now (for getProgress)
					this.removeLoadedResource(d);
					this.onLoaded(d);
				} catch (e) {
					console.warn("Failed to load resource with descriptor: ", e.serialize(['id']));
					this.removeLoadedResource(e);
					this.onLoaded(e);
					if (e.getFullPath) console.warn('Full path: ', e.getFullPath());
				} finally {
					this.loadingCount--;

					// Call progress callbacks
					for(var i = 0; i < this.progressCallbacks.length; i++) {
						this.progressCallbacks[i](this.getProgress());
					}
				}
			}
		);

		this.queue = [];

		await Promise.allSettled(queue.map(fn => fn()));

		if (this.loadingCount === 0) {
			this.callDoneCallbacks();
		}
	}

	// Private methods
	/** Removes a descriptor from the loading list */
	removeLoadedResource(descriptor): any {
		for (var i in this.loading) {
			if (this.loading[i][0]===descriptor) {
				this.loading.splice(i, 1);
				break;
			}
		}
	}

	/** Calls and clears the callbacks registered through load() */
	callDoneCallbacks(): any {
		var doneCallbacks=this.callbacks;
		this.callbacks=[];
		for(var c = 0; c < doneCallbacks.length; c++) {
			doneCallbacks[c]();
		}
	}

	// Protected methods
	/** Must be overridden by child class to create resources of appropriate type */
	createResource(descriptor: T): R {
		throw "createResource not implemented by this instance of Manager";
	}

	/**
	 * Must load given resource from location described by descriptor
	 * @param descriptor Instance of resource descriptor
	 * @param resource Resource that will be loaded (created with createResource)
	 * @return The descriptor (after descriptorCallback) and the loaded resource
	 * @throws The descriptor, on failure
	 */
	async loadResource(descriptor: T, resource: R): Promise<[T, R]> {
		throw "loadResource not implemented by this instance of Manager";
	}
}

globalThis.Manager = Manager;
export default Manager;
