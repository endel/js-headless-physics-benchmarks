// One adapter per engine build.
// Every engine steps 1/60 s, single-threaded, sleeping off, at its own default solver effort:
// iteration counts mean different things per solver, so `settings` reports them instead.

const DT = 1 / 60, SUBSTEPS = 4, GRAVITY = -10, FRICTION = 0.6, DENSITY = 1;

const isNode = typeof process !== "undefined" && !!process.versions?.node;

// Loaders built for the web fetch() their WASM, which Node can't do for a file: URL.
async function wasmBytes(specifier) {
  if (!isNode) return undefined;
  const { readFile } = await import("node:fs/promises");
  const { fileURLToPath } = await import("node:url");
  return readFile(fileURLToPath(import.meta.resolve(specifier)));
}

// A world adapter's methods:
//   addBox / addSphere / addHull(dynamic, x, y, z, ...) -> handle
//   addAnchor(x, y, z) -> handle of a static body to hang joints from
//   addJoint(a, b, x, y, z): ball joint at a world point
//   raycast(ox, oy, oz, dx, dy, dz) -> fraction of the closest hit along d, or -1
// Bodies are created unrotated, so a joint's local anchors are plain offsets.

function wrapBox3d(m) {
  return {
    createWorld({ sleep = false } = {}) {
      m._bw_create_world(GRAVITY, sleep ? 1 : 0);
      return {
        addBox: (dyn, x, y, z, hx, hy, hz) => m._bw_add_box(dyn ? 1 : 0, x, y, z, hx, hy, hz, FRICTION, DENSITY),
        addSphere: (dyn, x, y, z, r) => m._bw_add_sphere(dyn ? 1 : 0, x, y, z, r, FRICTION, DENSITY),
        addHull(dyn, x, y, z, points) {
          const p = m._malloc(points.byteLength);
          m.HEAPF32.set(points, p >> 2);
          const handle = m._bw_add_hull(dyn ? 1 : 0, x, y, z, p, points.length / 3, FRICTION, DENSITY);
          m._free(p);
          return handle;
        },
        addAnchor: (x, y, z) => m._bw_add_sphere(0, x, y, z, 0.01, FRICTION, DENSITY),
        addJoint: (a, b, x, y, z) => m._bw_add_spherical_joint(a, b, x, y, z),
        raycast: (ox, oy, oz, dx, dy, dz) => m._bw_raycast(ox, oy, oz, dx, dy, dz),
        step: () => m._bw_step(DT, SUBSTEPS),
        count: () => m._bw_body_count(),
        readEach(out) {
          const n = m._bw_body_count();
          for (let i = 0; i < n; i++) {
            out[i * 3] = m._bw_body_coord(i, 0);
            out[i * 3 + 1] = m._bw_body_coord(i, 1);
            out[i * 3 + 2] = m._bw_body_coord(i, 2);
          }
        },
        // 7 floats per body, a view straight into the WASM heap
        readBulk() {
          const p = m._bw_read_transforms() >> 2;
          return m.HEAPF32.subarray(p, p + 7 * m._bw_body_count());
        },
        destroy: () => m._bw_destroy_world(),
      };
    },
  };
}

function wrapRapier(R) {
  return {
    createWorld({ sleep = false } = {}) {
      const world = new R.World({ x: 0, y: GRAVITY, z: 0 });
      world.timestep = DT;
      world.numSolverIterations = SUBSTEPS;
      const bodies = [];
      const ray = new R.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 });
      const add = (dyn, x, y, z, collider) => {
        collider.setFriction(FRICTION).setRestitution(0).setDensity(DENSITY);
        if (!dyn) return void world.createCollider(collider.setTranslation(x, y, z));
        const body = world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(x, y, z).setCanSleep(sleep));
        world.createCollider(collider, body);
        bodies.push(body);
        return { b: body, x, y, z };
      };
      return {
        addBox: (dyn, x, y, z, hx, hy, hz) => add(dyn, x, y, z, R.ColliderDesc.cuboid(hx, hy, hz)),
        addSphere: (dyn, x, y, z, r) => add(dyn, x, y, z, R.ColliderDesc.ball(r)),
        addHull: (dyn, x, y, z, points) => add(dyn, x, y, z, R.ColliderDesc.convexHull(points)),
        addAnchor: (x, y, z) => ({ b: world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(x, y, z)), x, y, z }),
        addJoint(a, b, x, y, z) {
          const data = R.JointData.spherical({ x: x - a.x, y: y - a.y, z: z - a.z }, { x: x - b.x, y: y - b.y, z: z - b.z });
          world.createImpulseJoint(data, a.b, b.b, true);
        },
        raycast(ox, oy, oz, dx, dy, dz) {
          ray.origin.x = ox, ray.origin.y = oy, ray.origin.z = oz;
          ray.dir.x = dx, ray.dir.y = dy, ray.dir.z = dz;
          const hit = world.castRay(ray, 1, true);
          return hit ? hit.timeOfImpact : -1;
        },
        step: () => world.step(),
        count: () => bodies.length,
        readEach(out) {
          for (let i = 0; i < bodies.length; i++) {
            const t = bodies[i].translation();
            out[i * 3] = t.x;
            out[i * 3 + 1] = t.y;
            out[i * 3 + 2] = t.z;
          }
        },
        destroy: () => world.free(),
      };
    },
  };
}

function wrapJolt(J) {
  const STATIC = 0, MOVING = 1;
  return {
    createWorld({ sleep = false } = {}) {
      const settings = new J.JoltSettings();
      // the defaults (10240 bodies and contact constraints) silently drop contacts in the big scenes
      settings.mMaxBodies = 32768;
      settings.mMaxBodyPairs = 131072;
      settings.mMaxContactConstraints = 65536;
      const pairs = new J.ObjectLayerPairFilterTable(2);
      pairs.EnableCollision(STATIC, MOVING);
      pairs.EnableCollision(MOVING, MOVING);
      const layers = new J.BroadPhaseLayerInterfaceTable(2, 2);
      layers.MapObjectToBroadPhaseLayer(STATIC, new J.BroadPhaseLayer(0));
      layers.MapObjectToBroadPhaseLayer(MOVING, new J.BroadPhaseLayer(1));
      settings.mObjectLayerPairFilter = pairs;
      settings.mBroadPhaseLayerInterface = layers;
      settings.mObjectVsBroadPhaseLayerFilter = new J.ObjectVsBroadPhaseLayerFilterTable(layers, 2, pairs, 2);
      const jolt = new J.JoltInterface(settings);
      J.destroy(settings);
      const system = jolt.GetPhysicsSystem();
      const iface = system.GetBodyInterface();
      const v = new J.Vec3(0, GRAVITY, 0);
      system.SetGravity(v);
      const pos = new J.RVec3(0, 0, 0), rot = new J.Quat(0, 0, 0, 1);
      const bodies = [];
      const add = (dyn, x, y, z, shape) => {
        pos.Set(x, y, z);
        const def = new J.BodyCreationSettings(shape, pos, rot, dyn ? J.EMotionType_Dynamic : J.EMotionType_Static, dyn ? MOVING : STATIC);
        def.mFriction = FRICTION;
        def.mRestitution = 0;
        def.mAllowSleeping = sleep;
        const body = iface.CreateBody(def);
        J.destroy(def);
        iface.AddBody(body.GetID(), J.EActivation_Activate);
        if (dyn) bodies.push(body);
        return body;
      };
      const dense = (shape) => (shape.SetDensity(DENSITY), shape);
      const query = system.GetNarrowPhaseQuery();
      const ray = new J.RRayCast(), raySettings = new J.RayCastSettings(), collector = new J.CastRayClosestHitCollisionCollector();
      const bpFilter = new J.BroadPhaseLayerFilter(), layerFilter = new J.ObjectLayerFilter();
      const bodyFilter = new J.BodyFilter(), shapeFilter = new J.ShapeFilter();
      return {
        addBox(dyn, x, y, z, hx, hy, hz) {
          v.Set(hx, hy, hz);
          // Jolt rounds box corners by 0.05 by default, shrunk here for thin shapes
          return add(dyn, x, y, z, dense(new J.BoxShape(v, Math.min(0.05, hx, hy, hz), null)));
        },
        addSphere: (dyn, x, y, z, r) => add(dyn, x, y, z, dense(new J.SphereShape(r, null))),
        addHull(dyn, x, y, z, points) {
          const def = new J.ConvexHullShapeSettings();
          def.mDensity = DENSITY;
          for (let i = 0; i < points.length; i += 3) {
            v.Set(points[i], points[i + 1], points[i + 2]);
            def.mPoints.push_back(v);
          }
          const result = def.Create();
          const shape = result.Get();
          shape.AddRef();
          result.Clear();
          J.destroy(def);
          return add(dyn, x, y, z, shape);
        },
        addAnchor: (x, y, z) => add(false, x, y, z, new J.SphereShape(0.01, null)),
        addJoint(a, b, x, y, z) {
          const def = new J.PointConstraintSettings();
          def.mSpace = J.EConstraintSpace_WorldSpace;
          pos.Set(x, y, z);
          def.mPoint1 = pos;
          def.mPoint2 = pos;
          system.AddConstraint(def.Create(a, b));
          J.destroy(def);
        },
        raycast(ox, oy, oz, dx, dy, dz) {
          pos.Set(ox, oy, oz);
          v.Set(dx, dy, dz);
          ray.mOrigin = pos;
          ray.mDirection = v;
          collector.Reset();
          query.CastRay(ray, raySettings, collector, bpFilter, layerFilter, bodyFilter, shapeFilter);
          return collector.HadHit() ? collector.mHit.mFraction : -1;
        },
        step: () => jolt.Step(DT, 1),
        count: () => bodies.length,
        readEach(out) {
          for (let i = 0; i < bodies.length; i++) {
            const p = bodies[i].GetPosition();
            out[i * 3] = p.GetX();
            out[i * 3 + 1] = p.GetY();
            out[i * 3 + 2] = p.GetZ();
          }
        },
        destroy: () => J.destroy(jolt),
      };
    },
  };
}

function wrapPhysX(P, solver) {
  const version = P.PHYSICS_VERSION;
  const foundation = P.CreateFoundation(version, new P.PxDefaultAllocator(), new P.PxDefaultErrorCallback());
  const scale = new P.PxTolerancesScale();
  const physics = P.CreatePhysics(version, foundation, scale);
  P.InitExtensions(physics); // joints live there
  const dispatcher = P.DefaultCpuDispatcherCreate(0); // 0 workers: simulate on the calling thread
  const material = physics.createMaterial(FRICTION, FRICTION, 0);
  const flags = new P.PxShapeFlags(P.PxShapeFlagEnum.eSCENE_QUERY_SHAPE | P.PxShapeFlagEnum.eSIMULATION_SHAPE);
  const filter = new P.PxFilterData(1, 1, 0, 0);
  const pose = new P.PxTransform(P.PxIDENTITYEnum.PxIdentity), poseB = new P.PxTransform(P.PxIDENTITYEnum.PxIdentity);
  const gravity = new P.PxVec3(0, GRAVITY, 0);
  const cooking = new P.PxCookingParams(scale);
  const convexFlags = new P.PxConvexFlags(P.PxConvexFlagEnum.eCOMPUTE_CONVEX);
  const origin = new P.PxVec3(0, 0, 0), dir = new P.PxVec3(0, 0, 0), hit = new P.PxRaycastResult();
  return {
    createWorld({ sleep = false } = {}) {
      const desc = new P.PxSceneDesc(scale);
      desc.set_gravity(gravity);
      desc.set_cpuDispatcher(dispatcher);
      desc.set_filterShader(P.DefaultFilterShader());
      desc.set_solverType(P.PxSolverTypeEnum[solver]);
      const scene = physics.createScene(desc);
      P.destroy(desc);
      const bodies = [], actors = [];
      const add = (dyn, x, y, z, geometry) => {
        pose.p.x = x, pose.p.y = y, pose.p.z = z;
        const body = dyn ? physics.createRigidDynamic(pose) : physics.createRigidStatic(pose);
        if (geometry) {
          const shape = physics.createShape(geometry, material, true, flags);
          shape.setSimulationFilterData(filter);
          P.destroy(geometry);
          body.attachShape(shape);
          shape.release();
        }
        if (dyn) {
          P.PxRigidBodyExt.prototype.updateMassAndInertia(body, DENSITY);
          if (!sleep) body.setSleepThreshold(0);
          bodies.push(body);
        }
        scene.addActor(body);
        actors.push(body);
        return { b: body, x, y, z };
      };
      return {
        addBox: (dyn, x, y, z, hx, hy, hz) => add(dyn, x, y, z, new P.PxBoxGeometry(hx, hy, hz)),
        addSphere: (dyn, x, y, z, r) => add(dyn, x, y, z, new P.PxSphereGeometry(r)),
        addHull(dyn, x, y, z, points) {
          const n = points.length / 3, list = new P.PxArray_PxVec3(n);
          for (let i = 0; i < n; i++) {
            const p = list.get(i);
            p.x = points[i * 3], p.y = points[i * 3 + 1], p.z = points[i * 3 + 2];
          }
          const def = new P.PxConvexMeshDesc();
          def.flags = convexFlags;
          def.points.count = n;
          def.points.stride = 12;
          def.points.data = list.begin();
          const mesh = P.CreateConvexMesh(cooking, def);
          P.destroy(def);
          P.destroy(list);
          return add(dyn, x, y, z, new P.PxConvexMeshGeometry(mesh));
        },
        addAnchor: (x, y, z) => add(false, x, y, z, null),
        addJoint(a, b, x, y, z) {
          pose.p.x = x - a.x, pose.p.y = y - a.y, pose.p.z = z - a.z;
          poseB.p.x = x - b.x, poseB.p.y = y - b.y, poseB.p.z = z - b.z;
          P.SphericalJointCreate(physics, a.b, pose, b.b, poseB);
        },
        raycast(ox, oy, oz, dx, dy, dz) {
          const length = Math.hypot(dx, dy, dz);
          origin.x = ox, origin.y = oy, origin.z = oz;
          dir.x = dx / length, dir.y = dy / length, dir.z = dz / length;
          // Without a filter callback every hit comes back as a touch, so the closest is picked here.
          hit.clear();
          if (!scene.raycast(origin, dir, length, hit)) return -1;
          let nearest = Infinity;
          for (let i = hit.getNbTouches() - 1; i >= 0; i--) nearest = Math.min(nearest, hit.getTouch(i).distance);
          return nearest / length;
        },
        step() {
          scene.simulate(DT);
          scene.fetchResults(true);
        },
        count: () => bodies.length,
        readEach(out) {
          for (let i = 0; i < bodies.length; i++) {
            const p = bodies[i].getGlobalPose().p;
            out[i * 3] = p.x;
            out[i * 3 + 1] = p.y;
            out[i * 3 + 2] = p.z;
          }
        },
        destroy() {
          scene.release();
        },
      };
    },
  };
}

function wrapHavok(hk) {
  const material = [FRICTION, FRICTION, 0, hk.MaterialCombine.GEOMETRIC_MEAN, hk.MaterialCombine.MAXIMUM];
  const identity = [0, 0, 0, 1], origin = [0, 0, 0], axisX = [1, 0, 0], axisY = [0, 1, 0];
  const everything = [0xffffffff, 0xffffffff], nobody = [BigInt(0)];
  return {
    createWorld({ sleep = false } = {}) {
      const world = hk.HP_World_Create()[1];
      hk.HP_World_SetGravity(world, [0, GRAVITY, 0]);
      const collector = hk.HP_QueryCollector_Create(1)[1];
      const bodies = [], all = [], shapes = [];
      let offsets = null;
      const add = (dyn, x, y, z, shape) => {
        hk.HP_Shape_SetMaterial(shape, material);
        hk.HP_Shape_SetDensity(shape, DENSITY);
        const body = hk.HP_Body_Create()[1];
        hk.HP_Body_SetShape(body, shape);
        hk.HP_Body_SetMotionType(body, dyn ? hk.MotionType.DYNAMIC : hk.MotionType.STATIC);
        if (dyn) {
          hk.HP_Body_SetMassProperties(body, hk.HP_Shape_BuildMassProperties(shape)[1]);
          if (!sleep) hk.HP_Body_SetActivationControl(body, hk.ActivationControl.ALWAYS_ACTIVE);
          bodies.push(body);
        }
        hk.HP_Body_SetQTransform(body, [[x, y, z], identity]);
        hk.HP_World_AddBody(world, body, false);
        all.push(body);
        shapes.push(shape);
        return { b: body, x, y, z };
      };
      return {
        // Havok takes full extents
        addBox: (dyn, x, y, z, hx, hy, hz) => add(dyn, x, y, z, hk.HP_Shape_CreateBox(origin, identity, [2 * hx, 2 * hy, 2 * hz])[1]),
        addSphere: (dyn, x, y, z, r) => add(dyn, x, y, z, hk.HP_Shape_CreateSphere(origin, r)[1]),
        addHull(dyn, x, y, z, points) {
          const p = hk._malloc(points.byteLength);
          hk.HEAPF32.set(points, p >> 2);
          const shape = hk.HP_Shape_CreateConvexHull(p, points.length / 3)[1];
          hk._free(p);
          return add(dyn, x, y, z, shape);
        },
        addAnchor: (x, y, z) => add(false, x, y, z, hk.HP_Shape_CreateSphere(origin, 0.01)[1]),
        addJoint(a, b, x, y, z) {
          const joint = hk.HP_Constraint_Create()[1];
          hk.HP_Constraint_SetParentBody(joint, a.b);
          hk.HP_Constraint_SetChildBody(joint, b.b);
          hk.HP_Constraint_SetAnchorInParent(joint, [x - a.x, y - a.y, z - a.z], axisX, axisY);
          hk.HP_Constraint_SetAnchorInChild(joint, [x - b.x, y - b.y, z - b.z], axisX, axisY);
          for (const axis of [hk.ConstraintAxis.LINEAR_X, hk.ConstraintAxis.LINEAR_Y, hk.ConstraintAxis.LINEAR_Z]) {
            hk.HP_Constraint_SetAxisMode(joint, axis, hk.ConstraintAxisLimitMode.LOCKED);
          }
          hk.HP_Constraint_SetCollisionsEnabled(joint, false);
          hk.HP_Constraint_SetEnabled(joint, true);
        },
        raycast(ox, oy, oz, dx, dy, dz) {
          hk.HP_World_CastRayWithCollector(world, collector, [[ox, oy, oz], [ox + dx, oy + dy, oz + dz], everything, false, nobody]);
          return hk.HP_QueryCollector_GetNumHits(collector)[1] > 0 ? hk.HP_QueryCollector_GetCastRayResult(collector, 0)[1][0] : -1;
        },
        step: () => hk.HP_World_Step(world, DT),
        count: () => bodies.length,
        readEach(out) {
          for (let i = 0; i < bodies.length; i++) {
            const p = hk.HP_Body_GetPosition(bodies[i])[1];
            out[i * 3] = p[0];
            out[i * 3 + 1] = p[1];
            out[i * 3 + 2] = p[2];
          }
        },
        // The world's body buffer holds a 4x4 transform per body, translation in the last column.
        readBulk() {
          offsets ??= Int32Array.from(bodies, (b) => hk.HP_Body_GetWorldTransformOffset(b)[1]);
          const base = hk.HP_World_GetBodyBuffer(world)[1], heap = hk.HEAPF32;
          const out = (this.bulk ??= new Float32Array(3 * bodies.length));
          for (let i = 0; i < offsets.length; i++) {
            const p = ((base + offsets[i]) >> 2) + 12;
            out[i * 3] = heap[p];
            out[i * 3 + 1] = heap[p + 1];
            out[i * 3 + 2] = heap[p + 2];
          }
          return out;
        },
        destroy() {
          hk.HP_QueryCollector_Release(collector);
          for (const body of all) hk.HP_Body_Release(body);
          for (const shape of shapes) hk.HP_Shape_Release(shape);
          hk.HP_World_Release(world);
        },
      };
    },
  };
}

function wrapCannon(C) {
  return {
    createWorld({ sleep = false } = {}) {
      const world = new C.World({ gravity: new C.Vec3(0, GRAVITY, 0), allowSleep: sleep });
      // the default broadphase tests every pair, which no one runs at these body counts
      world.broadphase = new C.SAPBroadphase(world);
      world.defaultContactMaterial.friction = FRICTION;
      world.defaultContactMaterial.restitution = 0;
      const bodies = [];
      const from = new C.Vec3(), to = new C.Vec3(), result = new C.RaycastResult();
      const add = (dyn, x, y, z, shape, volume) => {
        const body = new C.Body({ mass: dyn ? DENSITY * volume : 0, shape, position: new C.Vec3(x, y, z) });
        world.addBody(body);
        if (dyn) bodies.push(body);
        return { b: body, x, y, z };
      };
      return {
        addBox: (dyn, x, y, z, hx, hy, hz) => add(dyn, x, y, z, new C.Box(new C.Vec3(hx, hy, hz)), 8 * hx * hy * hz),
        addSphere: (dyn, x, y, z, r) => add(dyn, x, y, z, new C.Sphere(r), (4 / 3) * Math.PI * r ** 3),
        addAnchor: (x, y, z) => add(false, x, y, z, undefined, 0),
        addJoint(a, b, x, y, z) {
          world.addConstraint(new C.PointToPointConstraint(a.b, new C.Vec3(x - a.x, y - a.y, z - a.z), b.b, new C.Vec3(x - b.x, y - b.y, z - b.z)));
        },
        raycast(ox, oy, oz, dx, dy, dz) {
          from.set(ox, oy, oz);
          to.set(ox + dx, oy + dy, oz + dz);
          result.reset();
          world.raycastClosest(from, to, {}, result);
          return result.hasHit ? result.distance / Math.hypot(dx, dy, dz) : -1;
        },
        step: () => world.step(DT),
        count: () => bodies.length,
        readEach(out) {
          for (let i = 0; i < bodies.length; i++) {
            const p = bodies[i].position;
            out[i * 3] = p.x;
            out[i * 3 + 1] = p.y;
            out[i * 3 + 2] = p.z;
          }
        },
        destroy() {},
      };
    },
  };
}

function wrapCrashcat(c) {
  c.registerAll();
  const collector = c.createClosestCastRayCollector(), raySettings = c.createDefaultCastRaySettings();
  return {
    createWorld({ sleep = false } = {}) {
      const settings = c.createWorldSettings();
      settings.gravity = [0, GRAVITY, 0];
      settings.sleeping.allowSleeping = sleep;
      const moving = c.addObjectLayer(settings, c.addBroadphaseLayer(settings));
      const fixed = c.addObjectLayer(settings, c.addBroadphaseLayer(settings));
      c.enableCollision(settings, moving, moving);
      c.enableCollision(settings, moving, fixed);
      const world = c.createWorld(settings);
      const filter = c.filter.forWorld(world);
      const bodies = [];
      const add = (dyn, x, y, z, shape) => {
        const body = c.rigidBody.create(world, {
          shape,
          motionType: dyn ? c.MotionType.DYNAMIC : c.MotionType.STATIC,
          objectLayer: dyn ? moving : fixed,
          position: [x, y, z],
          quaternion: [0, 0, 0, 1],
          friction: FRICTION,
          restitution: 0,
        });
        if (dyn) bodies.push(body);
        return body;
      };
      return {
        addBox: (dyn, x, y, z, hx, hy, hz) =>
          add(dyn, x, y, z, c.box.create({ halfExtents: [hx, hy, hz], convexRadius: Math.min(0.05, hx, hy, hz), density: DENSITY })),
        addSphere: (dyn, x, y, z, r) => add(dyn, x, y, z, c.sphere.create({ radius: r, density: DENSITY })),
        addHull: (dyn, x, y, z, points) => add(dyn, x, y, z, c.convexHull.create({ positions: Array.from(points), density: DENSITY })),
        addAnchor: (x, y, z) => add(false, x, y, z, c.sphere.create({ radius: 0.01 })),
        addJoint(a, b, x, y, z) {
          c.pointConstraint.create(world, { bodyIdA: a.id, bodyIdB: b.id, pointA: [x, y, z], pointB: [x, y, z] });
        },
        raycast(ox, oy, oz, dx, dy, dz) {
          const length = Math.hypot(dx, dy, dz);
          collector.reset();
          c.castRay(world, collector, raySettings, [ox, oy, oz], [dx / length, dy / length, dz / length], length, filter);
          return collector.hit.status === c.CastRayStatus.COLLIDING ? collector.hit.fraction : -1;
        },
        step: () => c.updateWorld(world, undefined, DT),
        count: () => bodies.length,
        readEach(out) {
          for (let i = 0; i < bodies.length; i++) {
            const p = bodies[i].position;
            out[i * 3] = p[0];
            out[i * 3 + 1] = p[1];
            out[i * 3 + 2] = p[2];
          }
        },
        destroy() {},
      };
    },
  };
}

function wrapTumble(t) {
  const collector = t.createClosestCastRayCollector(), raySettings = t.createDefaultCastRaySettings();
  const p = [0, 0, 0];
  return {
    createWorld({ sleep = false } = {}) {
      const settings = t.createWorldSettings();
      settings.gravity = [0, GRAVITY, 0];
      settings.sleeping.allowSleeping = sleep;
      const moving = t.addObjectLayer(settings, t.addBroadphaseLayer(settings));
      const fixed = t.addObjectLayer(settings, t.addBroadphaseLayer(settings));
      t.enableCollision(settings, moving, moving);
      t.enableCollision(settings, moving, fixed);
      const world = t.createWorld(settings);
      const bodies = [];
      const add = (dyn, x, y, z, shape) => {
        const id = t.rigidBody.create(world, {
          shape,
          motionType: dyn ? t.MotionType.DYNAMIC : t.MotionType.STATIC,
          objectLayer: dyn ? moving : fixed,
          position: [x, y, z],
          quaternion: [0, 0, 0, 1],
          friction: FRICTION,
          restitution: 0,
          allowSleeping: sleep,
        });
        if (dyn) bodies.push(id);
        return id;
      };
      return {
        addBox: (dyn, x, y, z, hx, hy, hz) =>
          add(dyn, x, y, z, t.box.create({ halfExtents: [hx, hy, hz], convexRadius: Math.min(0.05, hx, hy, hz), density: DENSITY })),
        addSphere: (dyn, x, y, z, r) => add(dyn, x, y, z, t.sphere.create({ radius: r, density: DENSITY })),
        addHull: (dyn, x, y, z, points) => add(dyn, x, y, z, t.convexHull.create({ positions: Array.from(points), convexRadius: 0.05, density: DENSITY })),
        addAnchor: (x, y, z) => add(false, x, y, z, t.sphere.create({ radius: 0.01 })),
        addJoint: (a, b, x, y, z) => void t.pointConstraint.create(world, a, b, { pointA: [x, y, z], pointB: [x, y, z] }),
        raycast(ox, oy, oz, dx, dy, dz) {
          const length = Math.hypot(dx, dy, dz);
          collector.reset();
          t.castRay(world, collector, raySettings, [ox, oy, oz], [dx / length, dy / length, dz / length], length);
          return collector.hit.status === t.CastRayStatus.COLLIDING ? collector.hit.fraction : -1;
        },
        step: () => t.updateWorld(world, undefined, DT),
        count: () => bodies.length,
        readEach(out) {
          for (let i = 0; i < bodies.length; i++) {
            t.rigidBody.getPosition(p, world, bodies[i]);
            out[i * 3] = p[0];
            out[i * 3 + 1] = p[1];
            out[i * 3 + 2] = p[2];
          }
        },
        destroy: () => t.destroyWorld(world),
      };
    },
  };
}

function wrapBounce(B) {
  return {
    createWorld({ sleep = false } = {}) {
      const world = new B.World({ gravity: { x: 0, y: GRAVITY, z: 0 } });
      const bodies = [];
      const ray = new B.Ray();
      let fraction = -1;
      const onHit = (hit) => void (fraction = hit.fraction);
      const add = (dyn, x, y, z, shape) => {
        const def = { shape, position: [x, y, z], orientation: [0, 0, 0, 1], friction: FRICTION, restitution: 0, density: DENSITY, isSleepingEnabled: sleep };
        const body = dyn ? world.createDynamicBody(def) : world.createStaticBody(def);
        if (dyn) bodies.push(body);
        return { b: body, x, y, z };
      };
      return {
        addBox: (dyn, x, y, z, hx, hy, hz) => add(dyn, x, y, z, world.createBox({ width: 2 * hx, height: 2 * hy, depth: 2 * hz })),
        addSphere: (dyn, x, y, z, r) => add(dyn, x, y, z, world.createSphere({ radius: r })),
        addHull: (dyn, x, y, z, points) => add(dyn, x, y, z, world.createConvexHull(points)),
        addAnchor: (x, y, z) => add(false, x, y, z, world.createSphere({ radius: 0.01 })),
        addJoint(a, b, x, y, z) {
          world.createPointConstraint({ bodyA: a.b, bodyB: b.b, positionA: [x - a.x, y - a.y, z - a.z], positionB: [x - b.x, y - b.y, z - b.z] });
        },
        raycast(ox, oy, oz, dx, dy, dz) {
          const length = Math.hypot(dx, dy, dz);
          ray.origin.set([ox, oy, oz]);
          ray.direction.set([dx / length, dy / length, dz / length]);
          ray.length = length;
          fraction = -1;
          world.castRay(onHit, ray, true);
          return fraction;
        },
        step: () => world.takeOneStep(DT),
        count: () => bodies.length,
        readEach(out) {
          for (let i = 0; i < bodies.length; i++) {
            const p = bodies[i].position;
            out[i * 3] = p.x;
            out[i * 3 + 1] = p.y;
            out[i * 3 + 2] = p.z;
          }
        },
        destroy() {},
      };
    },
  };
}

const box3d = (file) => ({
  kind: "wasm",
  version: "905a3b5",
  settings: `${SUBSTEPS} sub-steps`,
  import: () => import(`./dist/${file}.mjs`),
  init: async (mod) => wrapBox3d(await mod.default()),
});

const rapier = (pkg) => ({
  kind: "wasm",
  pkg,
  settings: `${SUBSTEPS} solver iterations`,
  import: () => import(pkg),
  init: async (mod) => {
    const R = mod.default;
    await R.init();
    return wrapRapier(R);
  },
});

// Built single-threaded with SIMD by build-jolt.sh
const jolt = {
  kind: "wasm",
  version: "1.1.2",
  settings: "10 velocity + 2 position iterations",
  import: () => import("./dist/jolt-simd.mjs"),
  init: async (mod) => wrapJolt(await mod.default({ wasmBinary: await wasmBytes("./dist/jolt-physics.wasm.wasm") })),
};

const physx = (solver, settings) => ({
  kind: "wasm",
  pkg: "physx-js-webidl",
  settings,
  import: () => import("physx-js-webidl"),
  init: async (mod) => {
    const wasmBinary = await wasmBytes("physx-js-webidl/physx-js-webidl.wasm");
    if (!isNode) return wrapPhysX(await mod.default(), solver);
    // the published loader refuses to start under Node, so it gets a browser's globals while it does
    const saved = globalThis.process;
    globalThis.process = undefined;
    globalThis.window = globalThis;
    try {
      return wrapPhysX(await mod.default({ wasmBinary }), solver);
    } finally {
      globalThis.process = saved;
      delete globalThis.window;
    }
  },
});

const tumble = {
  kind: "wasm",
  pkg: "tumble.js",
  settings: "10 velocity + 2 position iterations",
  import: () => import("tumble.js"),
  init: async (mod) => {
    await mod.init({ wasm: await wasmBytes("tumble.js/tumble.wasm") });
    return wrapTumble(mod);
  },
};

const havok = {
  kind: "wasm",
  pkg: "@babylonjs/havok",
  settings: "defaults (not exposed)",
  import: () => import("@babylonjs/havok"),
  init: async (mod) => wrapHavok(await mod.default({ wasmBinary: await wasmBytes("@babylonjs/havok/lib/esm/HavokPhysics.wasm") })),
};

const js = (pkg, wrap, settings, lacks = []) => ({
  kind: "js",
  pkg,
  settings,
  lacks,
  import: () => import(pkg),
  init: async (mod) => wrap(mod),
});

export const engines = {
  "box3d": box3d("box3d"),
  "box3d-simd": box3d("box3d-simd"),
  "rapier": rapier("@dimforge/rapier3d-compat"),
  "rapier-simd": rapier("@dimforge/rapier3d-simd-compat"),
  "rapier-deterministic": rapier("@dimforge/rapier3d-deterministic-compat"),
  "jolt-simd": jolt,
  "physx-pgs": physx("ePGS", "PGS, 4 position + 1 velocity iterations"),
  "physx-tgs": physx("eTGS", "TGS, 4 position + 1 velocity iterations"),
  "havok": havok,
  "tumble": tumble,
  "crashcat": js("crashcat", wrapCrashcat, "10 velocity + 2 position iterations"),
  "bounce": js("@perplexdotgg/bounce", wrapBounce, "defaults"),
  "cannon-es": js("cannon-es", wrapCannon, "10 solver iterations, SAP broadphase", ["hull"]),
};
