#include "Core/PFGameSettings.h"

UPFGameSettings::UPFGameSettings()
{
	CategoryName = TEXT("Game");
	SectionName = TEXT("Frontline Tuning");
}

const UPFGameSettings& UPFGameSettings::Get()
{
	const UPFGameSettings* Settings = GetDefault<UPFGameSettings>();
	check(Settings);
	return *Settings;
}
