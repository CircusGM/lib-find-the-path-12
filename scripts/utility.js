import { Point, PointFactory, AngleTypes, getTokenSource } from "./point.js"
import { Path } from "./pathManager.js"

export class FTPUtility
{
	constructor (data_)
	{
		this._path = data_?.path;
		this._token = data_?.token;
		this._tokenDoc = data_?.token?.document;
		this.collisionConfig = data_?.collisionConfig ? data_.collisionConfig
							      : this.defaultCollisionConfig ();
		this._name = data_?.name ? data_.name : this.defaultName ();
		// Highlight layers are created lazily: ready also fires in worlds with no scene.
	}

	defaultCollisionConfig () { return { checkCollision: true, whitelist: new Array () }; }
	defaultName () { return "FTPUtility"; }

	clearHighlights () { canvas.interface?.grid?.clearHighlightLayer(this._name); }

	collision (newSegment_, collisionConfig_ = this.collisionConfig)
	{
		if (! collisionConfig_.checkCollision)
			return false;
	
		const pf = new PointFactory (newSegment_.metric);

		// Make a copy of the array
		let whitelist = new Array ();

		if (this.tokenDoc)
			whitelist.push (this.tokenDoc.id)
		for (let id of collisionConfig_.whitelist)
			whitelist.push (id);

		const checkForToken = (id_, whitelist_) => {
			for (let tokenId of whitelist_)
				if (id_ === (tokenId?.id ?? tokenId))
					return true;

			return false;
		};

		for (let token of canvas.tokens.placeables)
		{
			if (checkForToken (token.document.id, whitelist))
				continue;

			const tokenSegment = pf.segmentFromToken (token);

			for (let point of tokenSegment.pointSet)
				if (newSegment_.contains (point))
					return true;
		}
	
		return false;
	}

	// Checks if a token could be moved from oldSegment_ to newSegment_
	isTraversable (oldSegment_, newSegment_, collisionConfig_ = this.collisionConfig)
	{
		return ! this.collision (newSegment_, collisionConfig_) && this.los (oldSegment_, newSegment_, "move");
	}
	
	/*
		@points_ An Array of Point objects
	*/
	highlightPoints (points_, config_ = { "data": {}, "retain": false })
	{
		if (! config_.retain)
			this.clearHighlights ();

		let pointOverlap = new Map ();

		points_.forEach (p => {
			if (! p.isValid)
				return;

			if (! pointOverlap.has (p))
				pointOverlap.set (p, 1);
			else
				pointOverlap.set (p, pointOverlap.get (p) + 1);
		});

		for (let point of pointOverlap.keys ())
			{
			const grid = canvas.interface?.grid;
			if (!canvas.ready || !grid) return;
			grid.addHighlightLayer(this._name);
			grid.highlightPosition(this._name, { ...config_.data, x: point.px, y: point.py });
		}
	}
	highlightSegments (segs_, config_ = { "data": {} })
	{
		let uniquePoints = new Map ();
		let points = new Array ();

		for (let seg of segs_)
		{
			if (uniquePoints.has (seg.id))
				continue;

			uniquePoints.set (seg.id, 1);
			for (let point of seg.pointSet)
				points.push (point);
		}

		return this.highlightPoints (points, config_);
	}

	// Assumes that oldSegment_ and newSegment_ have the same dimensions!
	los (oldSegment_, newSegment_, type = "sight")
	{
		if (! oldSegment_ || oldSegment_.equals (newSegment_)) 
			return true;
	
		if (! newSegment_)
			return false;
	
		if (oldSegment_.width !== newSegment_.width || oldSegment_.height !== newSegment_.height)
		{
			console.log ("FindThePath | Invalid LoS comparison between Points of mismatching dimension");
			return false;
		}

		if (! oldSegment_.isValid || ! newSegment_.isValid)
			return false;

		// Sample each occupied cell at its actual center. The final cell may be
		// fractional (Tiny tokens and non-square footprints), not a full grid square.
		const samples = segment => segment.pointSet.map(point => ({
			x: point.px + Math.min(1, segment.point.x + segment.width - point.x) * canvas.grid.size / 2,
			y: point.py + Math.min(1, segment.point.y + segment.height - point.y) * canvas.grid.size / 2
		}));
		const ps1 = samples(oldSegment_);
		const ps2 = samples(newSegment_);

		// A token may take up multiple tiles, and it moves by translation from an old set to a new set. A movement is valid if, for each translation, the old tile has line of sight on the new tile and each tile in the new set has los on every other tile in the set.
		for (let i = 0; i < ps1.length; ++i)
		{		
			if (this.testCollision(
			    ps1[i],
			    ps2[i],
			    { type }
			))
				return false;
	
			const p = ps2[i];

			// If A has los on B then B has los on A, so we only need to check half of these
			for (let j = i + 1; j < ps2.length; ++j)
				if (this.testCollision(
					p,
					ps2[j],
					{ type }
				))
					return false;
		}

		return true;
	}
	
	// Checks line of sight between the centers of two segments
	// Returns true if los is not blocked by a wall
	losCenter (startSegment_, endSegment_)
	{
		if (! startSegment_ || startSegment_.equals (endSegment_)) 
			return true;
	
		if (! endSegment_)
			return false;
	
		if (! startSegment_.isValid || ! endSegment_.isValid)
			return false;

		const p1 = startSegment_.center;
		const p2 = endSegment_.center;

		return !this.testCollision(
			{ x: p1.px, y: p1.py },
			{ x: p2.px, y: p2.py },
			{ type: "sight" }
		);
	}

	partialLOS (oldSegment_, newSegment_)
	{
		if (! oldSegment_.isValid || ! newSegment_.isValid)
			return false;

		return this.testCollision(
			{ x: oldSegment_.center.px, y: oldSegment_.center.py },
			{ x: newSegment_.center.px, y: newSegment_.center.py },
			{ type: "sight" }
		);
	}

	// Use the token's public collision API to include its level, elevation and sources.
	testCollision(origin, destination, { type = "sight" } = {}) {
		const token = this.token?.document ? this.token : this.tokenDoc?.object;
		if (token) return token.checkCollision(destination, { origin, type, mode: "any" });
		return CONFIG.Canvas.polygonBackends[type].testCollision(origin, destination, {
			type, mode: "any", level: canvas.level
		});
	}

	// Moves the stored token to a grid segment_
	// The token is rotated to point toward the destination before moving. There is a delay in ms, rotationWait_,
	// between this rotation and movement
	async moveTokenToSegment (segment_, rotateWait_ = 100)
	{
		this.lastFailure = null;
		if (!this.tokenDoc) return this.failMovement("missing-token", "The moving token no longer exists.");

		const pf = new PointFactory (segment_.metric);
		const cur = pf.segmentFromToken (this.tokenDoc);

		if (segment_.equals (cur))
			return true;

		// Check if rotation is disabled
		if (!this.tokenDoc.lockRotation) {
			// Calculate the angular distance to the destination grid space
			const dTheta = cur.radialDistToSegment (segment_, this.tokenDoc.rotation, AngleTypes.DEG);

			if (dTheta)
			{
				// Rotate the token to face the direction it moves in
				await this.tokenDoc.update ({ rotation: (this.tokenDoc.rotation + dTheta) % 360 }).then (
				(resolve, reject) => { 
					// Wait between rotating and moving
					return new Promise (resolve => setTimeout (resolve, dTheta / 360 * rotateWait_));
				});
			}
		}

		try {
			const destination = {x: segment_.point.px, y: segment_.point.py};
			const token = this.tokenDoc.object ?? this.token;
			if (token?.constrainMovementPath) {
				// The D&D 5e override expects an options object.
				const [, constrained] = token.constrainMovementPath([
					{x: cur.point.px, y: cur.point.py}, destination
				], {});
				if (constrained) return this.failMovement("movement-constrained",
					"Foundry blocked the next movement segment. A wall, terrain, or movement restriction is in the way.", {destination});
			}
			// Core movement remains authoritative, including regions and other modules.
			const completed = await this.tokenDoc.move(destination, {autoRotate: false});
			if (!completed) return this.failMovement("movement-interrupted",
				"Foundry stopped the movement before its destination.", {destination});
			return true;
		} catch (error) {
			return this.failMovement("movement-error", "The movement request failed.", {error: error.message ?? String(error)});
		}
	}

	failMovement(code, message, details = {}) {
		this.lastFailure = {code, message, ...details,
			reached: this.tokenDoc ? {x: getTokenSource(this.tokenDoc).x, y: getTokenSource(this.tokenDoc).y} : null};
		return false;
	}

	async traverse (distFromEnd_ = 0, rotateWait_ = 100, moveWait_ = 250, approach_ = false)
	{
		this.lastFailure = null;
		if (!(this.path instanceof Path) || this.path.length === 0)
			return this.failMovement("invalid-path", "There is no usable movement route.");
		if (rotateWait_ < 0 || moveWait_ < 0)
			return this.failMovement("invalid-delay", "Movement delays must be nonnegative.");

		// Make sure the token still exists
		const token = canvas.tokens.get (this.path.token?.document.id);

		if (!token) return this.failMovement("missing-token", "The moving token is no longer on this scene.");

		// Make sure the token is where we think it is
		const pf = new PointFactory (this.path.path[0].origin.metric);
		const start = pf.fromToken (token);

		if (!start.equals(this.path.path[0].origin))
			return this.failMovement("stale-path", "The token moved after its route was planned. Plan a new route.");

		// Fail if the path doesn't get as close as we want
		if (!approach_ && this.path.terminus.distToDest > distFromEnd_)
			return this.failMovement("out-of-range", "The planned route does not reach attack range.");

		const pathToTraverse = approach_ ? this.path.path.map(n => n.originSeg) : this.path.within(distFromEnd_);

		// pathToTraverse[i = 0] is the current point
		for (let i = 1; i < pathToTraverse.length; ++i)
		{
			const success = await this.moveTokenToSegment (pathToTraverse[i], rotateWait_)

			// Keep the position reached when core movement is interrupted (for example by a region).
			if (!success) return false;

			// Wait between moves
			if (i !== pathToTraverse.length - 1)
				await new Promise (resolve => setTimeout (resolve, moveWait_));
		}

		return true;
	}

	get path () { return this._path; }
	set path (path_) { this._path = path_; }
	get token () { return this._token; }
	set token (token_)
	{
		this._token = token_;
		this._tokenDoc = token_.document;
	}
	get tokenDoc () { return this._tokenDoc; }
	set tokenDoc(tokenDoc_) { this._tokenDoc = tokenDoc_; }
};
