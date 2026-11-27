// Scalar-argument wrappers so JS can drive Box3D without marshalling structs.
#include "box3d/box3d.h"

#include <emscripten/emscripten.h>
#include <stdlib.h>

static b3WorldId g_world;
static b3BodyId* g_bodies;
static float* g_transforms;
static int g_count, g_capacity;

// every body, static ones too, so joints can name either end
static b3BodyId* g_all;
static int g_allCount, g_allCapacity;

static int Track( b3BodyId id )
{
	if ( g_count == g_capacity )
	{
		g_capacity = g_capacity ? 2 * g_capacity : 1024;
		g_bodies = realloc( g_bodies, g_capacity * sizeof( b3BodyId ) );
		g_transforms = realloc( g_transforms, g_capacity * 7 * sizeof( float ) );
	}
	g_bodies[g_count] = id;
	return g_count++;
}

static int Handle( b3BodyId id, int dynamic )
{
	if ( dynamic )
	{
		Track( id );
	}
	if ( g_allCount == g_allCapacity )
	{
		g_allCapacity = g_allCapacity ? 2 * g_allCapacity : 1024;
		g_all = realloc( g_all, g_allCapacity * sizeof( b3BodyId ) );
	}
	g_all[g_allCount] = id;
	return g_allCount++;
}

static b3BodyId MakeBody( int dynamic, float x, float y, float z )
{
	b3BodyDef def = b3DefaultBodyDef();
	def.type = dynamic ? b3_dynamicBody : b3_staticBody;
	def.position = (b3Pos){ x, y, z };
	return b3CreateBody( g_world, &def );
}

static b3ShapeDef MakeShapeDef( float friction, float density )
{
	b3ShapeDef def = b3DefaultShapeDef();
	def.baseMaterial.friction = friction;
	def.baseMaterial.restitution = 0.0f;
	def.density = density;
	return def;
}

EMSCRIPTEN_KEEPALIVE void bw_create_world( float gravityY, int enableSleep )
{
	b3WorldDef def = b3DefaultWorldDef();
	def.gravity = (b3Vec3){ 0.0f, gravityY, 0.0f };
	def.enableSleep = enableSleep;
	def.workerCount = 1;
	g_world = b3CreateWorld( &def );
	g_count = 0;
	g_allCount = 0;
}

EMSCRIPTEN_KEEPALIVE void bw_destroy_world( void )
{
	b3DestroyWorld( g_world );
	g_count = 0;
	g_allCount = 0;
}

EMSCRIPTEN_KEEPALIVE int bw_add_box( int dynamic, float x, float y, float z, float hx, float hy, float hz, float friction,
									 float density )
{
	b3BodyId body = MakeBody( dynamic, x, y, z );
	b3BoxHull box = b3MakeBoxHull( hx, hy, hz );
	b3ShapeDef def = MakeShapeDef( friction, density );
	b3CreateHullShape( body, &def, &box.base );
	return Handle( body, dynamic );
}

// points: x y z per vertex
EMSCRIPTEN_KEEPALIVE int bw_add_hull( int dynamic, float x, float y, float z, const float* points, int count, float friction,
									  float density )
{
	b3BodyId body = MakeBody( dynamic, x, y, z );
	b3HullData* hull = b3CreateHull( (const b3Vec3*)points, count, count );
	b3ShapeDef def = MakeShapeDef( friction, density );
	b3CreateHullShape( body, &def, hull );
	b3DestroyHull( hull );
	return Handle( body, dynamic );
}

// Ball joint at a world point
EMSCRIPTEN_KEEPALIVE void bw_add_spherical_joint( int a, int b, float x, float y, float z )
{
	b3Pos anchor = { x, y, z };
	b3SphericalJointDef def = b3DefaultSphericalJointDef();
	def.base.bodyIdA = g_all[a];
	def.base.bodyIdB = g_all[b];
	def.base.localFrameA.p = b3Body_GetLocalPoint( g_all[a], anchor );
	def.base.localFrameB.p = b3Body_GetLocalPoint( g_all[b], anchor );
	b3CreateSphericalJoint( g_world, &def );
}

// Closest hit along origin + t * d for t in [0, 1], or -1
EMSCRIPTEN_KEEPALIVE float bw_raycast( float ox, float oy, float oz, float dx, float dy, float dz )
{
	b3RayResult result = b3World_CastRayClosest( g_world, (b3Pos){ ox, oy, oz }, (b3Vec3){ dx, dy, dz }, b3DefaultQueryFilter() );
	return result.hit ? result.fraction : -1.0f;
}

EMSCRIPTEN_KEEPALIVE int bw_add_sphere( int dynamic, float x, float y, float z, float radius, float friction, float density )
{
	b3BodyId body = MakeBody( dynamic, x, y, z );
	b3Sphere sphere = { { 0.0f, 0.0f, 0.0f }, radius };
	b3ShapeDef def = MakeShapeDef( friction, density );
	b3CreateSphereShape( body, &def, &sphere );
	return Handle( body, dynamic );
}

EMSCRIPTEN_KEEPALIVE void bw_step( float dt, int subSteps )
{
	b3World_Step( g_world, dt, subSteps );
}

EMSCRIPTEN_KEEPALIVE int bw_awake_count( void )
{
	return b3World_GetAwakeBodyCount( g_world );
}

EMSCRIPTEN_KEEPALIVE int bw_body_count( void )
{
	return g_count;
}

// Bulk readback: px py pz qx qy qz qw per dynamic body, in creation order.
EMSCRIPTEN_KEEPALIVE float* bw_read_transforms( void )
{
	float* out = g_transforms;
	for ( int i = 0; i < g_count; ++i )
	{
		b3Pos p = b3Body_GetPosition( g_bodies[i] );
		b3Quat q = b3Body_GetRotation( g_bodies[i] );
		out[0] = (float)p.x, out[1] = (float)p.y, out[2] = (float)p.z;
		out[3] = q.v.x, out[4] = q.v.y, out[5] = q.v.z, out[6] = q.s;
		out += 7;
	}
	return g_transforms;
}

// Per-body readback, one call each, mirroring how a typical JS binding is used.
EMSCRIPTEN_KEEPALIVE float bw_body_coord( int index, int axis )
{
	b3Pos p = b3Body_GetPosition( g_bodies[index] );
	return axis == 0 ? (float)p.x : axis == 1 ? (float)p.y : (float)p.z;
}
