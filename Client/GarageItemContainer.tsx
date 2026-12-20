import {
  StyleSheet,
  Text,
  View,
  TouchableHighlight,
  Image,
  useWindowDimensions,
} from "react-native";
import React from "react";
import { Item } from "./garageItems";
import { SERVER_URL } from "./config";

const POLL_MS = 10 * 1000;

const images = {
  doorOpen: require("./assets/GarageDoorOpen.png"),
  doorClosed: require("./assets/GarageDoorClosed.png"),
  lightOn: require("./assets/LightOn.png"),
  lightOff: require("./assets/LightOff.png"),
};

// TODO: replace fetch with signedFetch (per-device signing, TODO step 5).
async function getStatus(): Promise<Item[]> {
  const response = await fetch(`${SERVER_URL}/api/status`);
  if (!response.ok) throw new Error(`GET /api/status: HTTP ${response.status}`);
  return (await response.json()) as Item[];
}

async function pressItem(item: Item): Promise<void> {
  const name = encodeURIComponent(item.name);
  const path =
    item.type === "door" ? `/api/doors/${name}/trigger` : `/api/lights/${name}/toggle`;
  const response = await fetch(`${SERVER_URL}${path}`, { method: "POST" });
  if (!response.ok) throw new Error(`POST ${path}: HTTP ${response.status}`);
}

export default function GarageItemContainer() {
  const [items, setItems] = React.useState<Item[]>([]);
  const { width } = useWindowDimensions();

  const refresh = React.useCallback(async () => {
    try {
      setItems(await getStatus());
    } catch (error) {
      console.error(error);
    }
  }, []);

  // Load once, then poll; the interval is cleared when the screen goes away.
  React.useEffect(() => {
    void refresh();
    const interval = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(interval);
  }, [refresh]);

  const onPress = async (item: Item) => {
    try {
      await pressItem(item);
    } catch (error) {
      console.error(error);
    }
    await refresh();
  };

  const sizes = {
    row: { height: 0.48 * width },
    item: { width: 0.5 * width, height: 0.435 * width },
    image: { width: 0.4 * width, height: 0.4 * width },
    text: { width: 0.5 * width, fontSize: 0.03 * width },
  };

  const rows: Item[][] = [];
  for (let i = 0; i < items.length; i += 2) rows.push(items.slice(i, i + 2));

  return (
    <View style={styles.container}>
      {rows.map((row) => (
        <View key={row.map((item) => item.name).join("|")} style={[styles.row, sizes.row]}>
          {row.map((item) => (
            <View key={`${item.type}:${item.name}`} style={[styles.item, sizes.item]}>
              <TouchableHighlight onPress={() => void onPress(item)}>
                <Image
                  source={
                    item.type === "door"
                      ? item.isOpen
                        ? images.doorOpen
                        : images.doorClosed
                      : item.isOn
                        ? images.lightOn
                        : images.lightOff
                  }
                  style={[styles.image, sizes.image]}
                />
              </TouchableHighlight>
              <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.text, sizes.text]}>
                {item.description}
              </Text>
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    flexDirection: "column",
    alignItems: "flex-start",
    backgroundColor: "#232629",
  },
  row: {
    flexDirection: "row",
    backgroundColor: "#232629",
    alignItems: "flex-start",
  },
  item: {
    flexDirection: "column",
    backgroundColor: "#232629",
  },
  text: {
    flex: 1,
    color: "#fff",
    textAlign: "center",
    textAlignVertical: "top",
  },
  image: {
    alignSelf: "center",
  },
});
