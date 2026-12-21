// PROJECT FRONTLINE - central tuning (Project Settings > Game > Frontline Tuning).
// Values are Unreal units (centimetres) and mirror shared/constants.js.

#pragma once

#include "CoreMinimal.h"
#include "Engine/DeveloperSettings.h"
#include "PFGameSettings.generated.h"

UCLASS(Config = Game, DefaultConfig, meta = (DisplayName = "Frontline Tuning"))
class PROJECTFRONTLINE_API UPFGameSettings : public UDeveloperSettings
{
	GENERATED_BODY()

public:
	UPFGameSettings();

	static const UPFGameSettings& Get();

	virtual FName GetCategoryName() const override { return TEXT("Game"); }

	/* ------------------------------ movement ------------------------------ */
	UPROPERTY(Config, EditAnywhere, Category = "Movement")
	float WalkSpeed = 440.f;			// 4.4 m/s

	UPROPERTY(Config, EditAnywhere, Category = "Movement")
	float SprintSpeed = 670.f;			// 6.7 m/s

	UPROPERTY(Config, EditAnywhere, Category = "Movement")
	float CrouchSpeed = 230.f;

	UPROPERTY(Config, EditAnywhere, Category = "Movement")
	float AdsSpeed = 290.f;

	UPROPERTY(Config, EditAnywhere, Category = "Movement")
	float SlideBoostSpeed = 760.f;

	UPROPERTY(Config, EditAnywhere, Category = "Movement")
	float SlideDuration = 0.55f;

	UPROPERTY(Config, EditAnywhere, Category = "Movement")
	float SlideCooldown = 1.1f;

	UPROPERTY(Config, EditAnywhere, Category = "Movement")
	float JumpVelocity = 550.f;			// -> ~77 cm apex at 1950 gravity

	UPROPERTY(Config, EditAnywhere, Category = "Movement")
	float GravityScale = 1.0f;

	UPROPERTY(Config, EditAnywhere, Category = "Movement")
	float GroundAcceleration = 6000.f;

	UPROPERTY(Config, EditAnywhere, Category = "Movement")
	float AirControl = 0.22f;

	UPROPERTY(Config, EditAnywhere, Category = "Movement")
	float StandEyeHeight = 162.f;

	UPROPERTY(Config, EditAnywhere, Category = "Movement")
	float CrouchEyeHeight = 100.f;

	/* ------------------------------- combat ------------------------------- */
	UPROPERTY(Config, EditAnywhere, Category = "Combat")
	float PlayerMaxHealth = 100.f;

	UPROPERTY(Config, EditAnywhere, Category = "Combat")
	float FallDamageSpeedThreshold = 1150.f;

	UPROPERTY(Config, EditAnywhere, Category = "Combat")
	float FallDamageScale = 9.f;

	UPROPERTY(Config, EditAnywhere, Category = "Combat")
	float HeadshotMultiplier = 2.0f;

	UPROPERTY(Config, EditAnywhere, Category = "Combat")
	float LimbMultiplier = 0.82f;

	/* -------------------------------- match ------------------------------- */
	UPROPERTY(Config, EditAnywhere, Category = "Match")
	int32 TeamSize = 3;

	UPROPERTY(Config, EditAnywhere, Category = "Match")
	int32 ScoreLimit = 30;

	UPROPERTY(Config, EditAnywhere, Category = "Match")
	float MatchDuration = 360.f;

	UPROPERTY(Config, EditAnywhere, Category = "Match")
	float WarmupDuration = 10.f;

	UPROPERTY(Config, EditAnywhere, Category = "Match")
	float RespawnDelay = 3.f;

	UPROPERTY(Config, EditAnywhere, Category = "Match")
	float SpawnProtection = 2.5f;

	UPROPERTY(Config, EditAnywhere, Category = "Match")
	bool bFillWithBots = true;

	/* ----------------------------- networking ----------------------------- */
	UPROPERTY(Config, EditAnywhere, Category = "Networking")
	float MaxLagCompensationSeconds = 0.25f;

	UPROPERTY(Config, EditAnywhere, Category = "Networking")
	int32 ServerTickRate = 60;

	UPROPERTY(Config, EditAnywhere, Category = "Networking")
	float SnapshotInterval = 0.05f;		// 20 Hz state updates for the prototype
};
