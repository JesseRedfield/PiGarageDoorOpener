// Shapes returned by GET /api/status. Keep in step with DoorStatus / LightStatus in Server/garageService.ts.

export type GarageDoor = {
  type: "door";
  name: string;
  description: string;
  isOpen: boolean;
};

export type Light = {
  type: "light";
  name: string;
  description: string;
  isOn: boolean;
};

export type Item = GarageDoor | Light;
