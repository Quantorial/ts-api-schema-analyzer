import { YAML, file } from "bun";
import {
  logSuggestions,
  analyzeSchemas,
} from "@quantorial/ts-api-schema-analyzer";

const objects = YAML.parse(await file("examples/openapi.yaml").text()) as {"components": {"schemas": object}};
logSuggestions(analyzeSchemas(objects["components"]["schemas"]));
