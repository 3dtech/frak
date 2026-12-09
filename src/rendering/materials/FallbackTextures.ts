import type CubeTexture from "rendering/materials/CubeTexture";
import type Texture from "rendering/materials/Texture";

/**
 * Plain white textures used by Sampler when its own texture is missing or
 * not loaded yet. Created lazily by Sampler on first use.
 */
const fallbackTextures: {
	texture: Texture | null;
	cubeTexture: CubeTexture | null;
} = {
	texture: null,
	cubeTexture: null,
};

export default fallbackTextures;
