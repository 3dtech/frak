import MeshRendererComponent from 'scene/components/MeshRendererComponent';

/** TextRendererComponent is used to add text components to scene rendering spaces */
class CanvasBoardRendererComponent extends MeshRendererComponent {
	type() {
		return "CanvasBoardRendererComponent";
	}
}

export default CanvasBoardRendererComponent;
