import { StyleSheet, Text, View, useWindowDimensions } from "react-native";
import React from "react";

export default function TitleBar() {
  const { width } = useWindowDimensions();

  return (
    <View style={[styles.container, { height: 0.12 * width }]}>
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        style={[styles.text, { fontSize: 0.1 * width }]}
      >
        Door Opener
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: "#1B8E99",
    alignItems: "center",
    justifyContent: "center",
  },
  text: {
    color: "#fff",
    textAlign: "center",
    width: "100%",
  },
});
